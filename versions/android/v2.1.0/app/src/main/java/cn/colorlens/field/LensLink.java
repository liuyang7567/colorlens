package cn.colorlens.field;

import android.app.Activity;
import android.bluetooth.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.*;
import android.provider.Settings;
import android.webkit.*;
import com.google.zxing.integration.android.IntentIntegrator;
import org.json.*;
import java.io.*;
import java.net.*;
import java.security.*;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.concurrent.*;
import javax.net.ssl.*;

// Only native requests to the explicitly paired workstation. No browser navigation.
final class LensLink {
    private static final int DEVICES=705, SCAN_CAMERA=709;
    private final Activity activity;
    private final WebView view;
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private volatile boolean closed;
    private volatile int scanning=-1,requesting=-1;
    private final ExecutorService videoIO=Executors.newSingleThreadExecutor();
    private final MovieReader movie;
    private volatile int moviePicker=-1;
    private Endpoint peer;
    private String ticket;
    private ClipData copied;
    private final Handler main=new Handler(Looper.getMainLooper());
    LensLink(Activity a,WebView w){activity=a;view=w;movie=new MovieReader(a);}
    private static String hex(byte[] data){
        StringBuilder text=new StringBuilder();for(byte b:data)text.append(String.format(java.util.Locale.ROOT,"%02x",b&255));return text.toString();
    }
    private static final class Endpoint implements X509TrustManager {
        final String host,pin,invite;
        final SSLSocketFactory sockets;
        Endpoint(String input)throws Exception {
            String[] fields=input.trim().split("\\|",-1);
            if(fields.length!=5||!fields[0].equals("CL1")||!fields[2].equals("45847")||!fields[3].matches("[0-9a-f]{64}")||!fields[4].matches("[0-9a-f]{48}"))throw new IllegalArgumentException();
            host=fields[1];pin=fields[3];invite=fields[4];
            if(!host.matches("(10\\.\\d{1,3}|192\\.168|172\\.(1[6-9]|2[0-9]|3[01]))\\.\\d{1,3}\\.\\d{1,3}"))throw new IllegalArgumentException();
            for(String s:host.split("\\."))if(Integer.parseInt(s)>255||!Integer.valueOf(s).toString().equals(s))throw new IllegalArgumentException();
            SSLContext tls=SSLContext.getInstance("TLS");tls.init(null,new TrustManager[]{this},null);sockets=tls.getSocketFactory();
        }
        public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
        public void checkClientTrusted(X509Certificate[] chain,String type)throws CertificateException{throw new CertificateException();}
        public void checkServerTrusted(X509Certificate[] chain,String type)throws CertificateException{
            try{
                if(chain==null||chain.length<1||!pin.equals(hex(MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded()))))throw new CertificateException();
                chain[0].checkValidity();
            }catch(GeneralSecurityException e){throw new CertificateException(e);}
        }
        JSONObject post(String op,String key,String last)throws Exception {
            HttpsURLConnection c=(HttpsURLConnection)new URL("https://"+host+":45847/"+op).openConnection(Proxy.NO_PROXY);
            c.setSSLSocketFactory(sockets);c.setHostnameVerifier((name,session)->host.equals(name));
            c.setConnectTimeout(3500);c.setReadTimeout(4000);c.setInstanceFollowRedirects(false);c.setUseCaches(false);
            c.setRequestMethod("POST");c.setRequestProperty("X-Lens",key);
            if(last!=null&&(last.equals("metadata")||last.matches("[a-f0-9-]{36}")))c.setRequestProperty("X-Frame",last);
            c.setDoOutput(true);c.setFixedLengthStreamingMode(0);
            try{
                c.getOutputStream().close();int result=c.getResponseCode();
                if(result==403)throw new SecurityException();if(result!=200)throw new IOException();
                try(InputStream in=c.getInputStream();ByteArrayOutputStream bytes=new ByteArrayOutputStream()){
                    byte[] block=new byte[16384];int n;
                    while((n=in.read(block))!=-1){if(bytes.size()+n>2100000)throw new IOException();bytes.write(block,0,n);}
                    return new JSONObject(bytes.toString("UTF-8"));
                }
            }finally{c.disconnect();}
        }
    }
    private void result(int id,JSONObject value,String message){
        if(closed)return;
        final String js="window.lensReply?.("+id+","+JSONObject.quote(message==null?"":message)+","+(value==null?"{}":value.toString())+")";
        main.post(()->{if(!closed&&!activity.isDestroyed())view.evaluateJavascript(js,null);});
    }
    private void clear(){peer=null;ticket=null;}
    private void network(int id,String op,String raw){
        if(closed)return;
        io.execute(()->{
            try{
                JSONObject data=new JSONObject(raw);
                if(op.equals("pair")){
                    Endpoint candidate=new Endpoint(data.optString("code"));
                    String key=candidate.post("pair",candidate.invite,null).getString("ticket");
                    if(!key.matches("[a-f0-9]{48}"))throw new IOException();
                    peer=candidate;ticket=key;result(id,new JSONObject().put("paired",true),null);return;
                }
                if(op.equals("leave")){
                    try{if(peer!=null)peer.post("leave",ticket,null);}catch(Exception ignored){}finally{clear();}
                    main.post(this::clearCopied);result(id,null,null);return;
                }
                if(peer==null){result(id,new JSONObject().put("paired",false),null);return;}
                if(op.equals("screen")){
                    JSONObject screen=peer.post("screen",ticket,data.optString("last"));
                    screen.put("paired",true).put("address",peer.host);result(id,screen,null);return;
                }
                if(op.equals("pin")||op.equals("getPin")||op.equals("record")||op.equals("finish")){
                    result(id,peer.post(op,ticket,null),null);return;
                }
                if(op.equals("handoff")){
                    String url=peer.post("publish",ticket,null).getString("publish");
                    if(!url.matches("rtmp://"+java.util.regex.Pattern.quote(peer.host)+":1935/input/[a-f0-9]{24}\\?user=[a-f0-9-]{36}&pass=[a-f0-9]{48}"))throw new IOException();
                    main.post(()->{if(closed)return;
                        try{
                            ClipboardManager b=activity.getSystemService(ClipboardManager.class);copied=ClipData.newPlainText("ColorLens",url);
                            PersistableBundle flags=new PersistableBundle();flags.putBoolean("android.content.extra.IS_SENSITIVE",true);copied.getDescription().setExtras(flags);
                            b.setPrimaryClip(copied);final ClipData active=copied;main.postDelayed(()->{if(copied==active)clearCopied();},90000);
                            Intent intent=activity.getPackageManager().getLaunchIntentForPackage("com.xiaomi.superhexa");
                            if(intent!=null)activity.startActivity(intent);
                            result(id,new JSONObject().put("opened",intent!=null),null);
                        }catch(Exception e){result(id,null,"请在前台复制地址，然后手动打开小米眼镜 App。");}
                    });return;
                }
                result(id,null,"不支持的连接操作");
            }catch(IllegalArgumentException e){result(id,null,"仅支持镜析电脑端生成的局域网配对码。请重新扫码。");}
            catch(SecurityException e){clear();main.post(this::clearCopied);result(id,null,"配对已失效或已被使用。请在电脑上重新生成配对码。");}
            catch(SSLException e){clear();main.post(this::clearCopied);result(id,null,"电脑身份已变化或时间有误，请核对时间并重新扫码。");}
            catch(Exception e){result(id,null,"无法连接电脑。请检查同一局域网、电脑接收状态与专用网络防火墙设置。");}
        });
    }
    private void clearCopied(){
        if(copied==null)return;
        try{ClipboardManager b=activity.getSystemService(ClipboardManager.class);ClipData clip=b.getPrimaryClip();
            if(clip!=null&&clip.getItemCount()==1&&copied.getItemAt(0).getText().equals(clip.getItemAt(0).getText()))b.clearPrimaryClip();
        }catch(Exception ignored){}copied=null;
    }
    private void openScanner(int id){
        if(closed||activity.isDestroyed()||activity.isFinishing()){scanning=-1;return;}
        try{
            new IntentIntegrator(activity).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                .setOrientationLocked(false).setBeepEnabled(false).setPrompt("扫描镜析电脑端的配对二维码").initiateScan();
        }catch(RuntimeException e){
            scanning=-1;
            result(id,null,"无法打开扫码相机。请在“连接”页选择“手动粘贴配对码”。");
        }
    }
    private void startScan(int id){
        if(scanning>=0){result(id,null,"请先完成本次扫码。");return;}
        scanning=id;
        if(activity.checkSelfPermission(android.Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED){
            openScanner(id);return;
        }
        try{activity.requestPermissions(new String[]{android.Manifest.permission.CAMERA},SCAN_CAMERA);}
        catch(RuntimeException e){scanning=-1;result(id,null,"无法请求相机权限，请手动粘贴配对码。");}
    }
    @JavascriptInterface public void dispatch(int id,String op,String raw){
        if(closed||op==null||raw==null||raw.length()>2048){result(id,null,"请检查连接信息。");return;}
        if(op.equals("movieOpen")){
            main.post(()->{try{if(closed)return;if(moviePicker>=0){result(id,null,"请先完成视频选择。");return;}moviePicker=id;activity.startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("video/*"),708);}
            catch(Exception e){moviePicker=-1;result(id,null,"无法打开视频选择器。");}});return;
        }
        if(op.equals("movieClose")||op.equals("movieFrame")){
            videoIO.execute(()->{
                try{
                    JSONObject arg=new JSONObject(raw);
                    if(op.equals("movieClose")){movie.clear();result(id,null,null);}
                    else result(id,movie.read(arg.getLong("millis"),arg.optBoolean("preview")),null);
                }catch(Exception e){result(id,null,"无法提取此处画面。请尝试其他时间或 H.264 MP4 录像。");}
            });return;
        }
        if(op.equals("scan")||op.equals("bluetooth")||op.equals("devices")){
            main.post(()->{
                if(closed)return;
                try{
                    if(op.equals("scan")){
                        startScan(id);return;
                    }
                    if(op.equals("devices")){
                        if(Build.VERSION.SDK_INT>=31&&activity.checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT)!=PackageManager.PERMISSION_GRANTED){
                            requesting=id;activity.requestPermissions(new String[]{android.Manifest.permission.BLUETOOTH_CONNECT},DEVICES);return;
                        }
                        showDevices(id);return;
                    }
                    activity.startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS));result(id,null,null);
                }catch(Exception e){result(id,null,"系统暂时无法打开，请从手机设置中检查权限。");}
            });return;
        }
        network(id,op,raw);
    }
    private void showDevices(int id){
        try{
            BluetoothAdapter adapter=activity.getSystemService(BluetoothManager.class).getAdapter();JSONArray names=new JSONArray();
            if(adapter==null||!adapter.isEnabled()){result(id,null,"请先在系统设置中打开蓝牙。");return;}
            for(BluetoothDevice item:adapter.getBondedDevices())if(item.getName()!=null)names.put(item.getName());
            result(id,new JSONObject().put("names",names),null);
        }catch(Exception e){result(id,null,"无法查看已配对设备，请检查附近设备权限。");}
    }
    void permission(int code,int[] grants){
        if(code==SCAN_CAMERA){
            if(closed||scanning<0)return;
            int id=scanning;
            if(grants.length>0&&grants[0]==PackageManager.PERMISSION_GRANTED)openScanner(id);
            else{
                scanning=-1;
                result(id,null,"未授权相机。请展开“手动粘贴配对码”，粘贴电脑端的配对码后点“连接”。");
            }
            return;
        }
        if(code!=DEVICES||requesting<0)return;
        int id=requesting;requesting=-1;
        if(grants.length>0&&grants[0]==PackageManager.PERMISSION_GRANTED)showDevices(id);else result(id,null,"未授权查看设备，仍可用系统蓝牙设置或官方 App 核对。");
    }
    boolean scanned(int code,int status,Intent data){
        if(code==708&&moviePicker>=0){
            int id=moviePicker;moviePicker=-1;
            if(status!=Activity.RESULT_OK||data==null){result(id,null,null);return true;}
            videoIO.execute(()->{try{result(id,movie.open(data),null);}catch(Exception e){result(id,null,"无法读取录像。请从电脑录像库点“导出”，再选择导出的 MP4。");}});return true;
        }
        if(scanning<0)return false;
        var scan=IntentIntegrator.parseActivityResult(code,status,data);if(scan==null)return false;
        int id=scanning;scanning=-1;String text=scan.getContents();
        if(text==null||text.length()>200)result(id,null,"未读到配对码，可重新扫码或手动粘贴。");
        else try{network(id,"pair",new JSONObject().put("code",text).toString());}catch(Exception e){result(id,null,"配对码格式错误");}
        return true;
    }
    void close(){closed=true;main.removeCallbacksAndMessages(null);clearCopied();io.shutdownNow();videoIO.shutdownNow();clear();}
}

