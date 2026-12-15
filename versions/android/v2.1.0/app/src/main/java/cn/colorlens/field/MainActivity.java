package cn.colorlens.field;

import android.annotation.SuppressLint;
import android.app.*;
import android.content.*;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Log;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import androidx.core.content.FileProvider;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import org.json.JSONObject;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;

public final class MainActivity extends Activity {
    private static final String ORIGIN="https://lab.colorlens.invalid";
    private static final int INPUT=10,CAPTURE=11,OUTPUT=12,RESTORE=13;
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private FrameLayout root;
    private WebView work,report;
    private LensLink link;
    private View screen;
    private WebChromeClient.CustomViewCallback dismiss;
    private LabStore store;
    private boolean debug;
    private ValueCallback<Uri[]> chooser;
    private File camera,staged;
    private FileOutputStream stream;
    private String name;
    private long length;
    private WebView origin;
    private volatile boolean exporting;
    private volatile boolean switching;

    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        debug=(getApplicationInfo().flags&ApplicationInfo.FLAG_DEBUGGABLE)!=0;
        WebView.setWebContentsDebuggingEnabled(debug);
        root=new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(247,250,249));
        ViewCompat.setOnApplyWindowInsetsListener(root,(v,insets)->{
            androidx.core.graphics.Insets pad=insets.getInsets(WindowInsetsCompat.Type.systemBars()|WindowInsetsCompat.Type.displayCutout()|WindowInsetsCompat.Type.ime());
            v.setPadding(pad.left,pad.top,pad.right,pad.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        setContentView(root);
        if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::goBack);
        TextView title=new TextView(this);title.setText("镜析   /   正在打开本机实验库");title.setGravity(Gravity.CENTER);title.setTextColor(0xff146963);root.addView(title);
        io.execute(()->{
            try{
                store=new LabStore(this);
                runOnUiThread(()->{if(!isDestroyed()){root.removeView(title);work=web("/index.html");}});
            }catch(Exception e){
                if(debug)Log.e("LensQA","Open failed",e);
                runOnUiThread(()->title.setText("无法打开实验库，请保留现有资料并检查存储空间。\n如需读取旧记录，请点这里打开移动测色。"));
                runOnUiThread(()->title.setOnClickListener(v->legacy()));
            }
        });
    }
    private void say(String text){runOnUiThread(()->{if(!isDestroyed())Toast.makeText(this,text,Toast.LENGTH_LONG).show();});}
    private void legacy(){startActivity(new Intent(this,FieldActivity.class));}
    private static String mime(String path){
        switch(path.substring(path.lastIndexOf('.')+1)){
            case "html":return "text/html";
            case "css":return "text/css";
            case "js":return "application/javascript";
            case "png":return "image/png";
            case "webp":return "image/webp";
            case "svg":return "image/svg+xml";
            case "wasm":return "application/wasm";
            case "txt":return "text/plain";
            default:return "application/octet-stream";
        }
    }
    private static WebResourceResponse missing(){return new WebResourceResponse("text/plain","UTF-8",404,"Not found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));}
    @SuppressLint("SetJavaScriptEnabled") private WebView web(String route){
        WebView view=new WebView(this);
        root.addView(view,new FrameLayout.LayoutParams(-1,-1));
        WebSettings s=view.getSettings();
        s.setAllowFileAccess(false);s.setAllowContentAccess(false);
        s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setTextZoom(100);s.setSupportZoom(false);
        view.setHorizontalScrollBarEnabled(false);
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest request){
                Uri url=request.getUrl();String path=url.getPath();
                if(!url.toString().startsWith(ORIGIN+"/")||path==null||path.contains("..")||!path.matches("/(samples/)?[a-zA-Z0-9_.-]+\\.(js|css|html|png|svg|webp|wasm|txt)"))return missing();
                try{
                    Map<String,String> headers=new HashMap<>();
                    headers.put("Content-Security-Policy","default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; media-src blob:; img-src 'self' blob: data:; connect-src 'self' blob:; font-src 'self' data:; form-action 'none'; base-uri 'none'; frame-src 'none'");
                    headers.put("X-Content-Type-Options","nosniff");
                    return new WebResourceResponse(mime(path),"UTF-8",200,"OK",headers,getAssets().open(path.substring(1)));
                }catch(Exception e){return missing();}
            }
        });
        view.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onConsoleMessage(ConsoleMessage m){if(debug)Log.d("LensQA",m.lineNumber()+" "+m.message());return true;}
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> callback,FileChooserParams p){
                if(chooser!=null){callback.onReceiveValue(null);return true;}
                chooser=callback;
                boolean images=Arrays.stream(p.getAcceptTypes()).anyMatch(t->t.startsWith("image/"));
                if(images)new AlertDialog.Builder(MainActivity.this).setTitle("导入图像").setItems(new String[]{"相机拍摄","相册或文件"},(d,n)->{if(n==0)capture();else pick(true,p.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);}).setOnCancelListener(d->selected(null)).show();
                else if(Arrays.stream(p.getAcceptTypes()).anyMatch(t->t.startsWith("video/"))){
                    try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("video/*"),INPUT);}
                    catch(Exception e){say("无法打开视频选择器");selected(null);}
                }else pick(false,p.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
                return true;
            }
            @Override public void onShowCustomView(View v,CustomViewCallback cb){screen=v;dismiss=cb;root.addView(v,new FrameLayout.LayoutParams(-1,-1));}
            @Override public void onHideCustomView(){exitFull();}
        });
        view.addJavascriptInterface(new Device(view),"LabDevice");
        if(route.equals("/index.html")){ link=new LensLink(this,view); view.addJavascriptInterface(link,"LensLink"); }
        view.loadUrl(ORIGIN+route);return view;
    }
    private void exitFull(){if(screen!=null){root.removeView(screen);screen=null;dismiss.onCustomViewHidden();}}
    @Override public void onBackPressed(){goBack();}
    private void goBack(){
        if(screen!=null){exitFull();return;}
        if(report!=null){root.removeView(report);report.destroy();report=null;return;}
        if(work==null){finish();return;}
        work.evaluateJavascript("window.phoneBack?.()",result->{if(!"true".equals(result))moveTaskToBack(true);});
    }
    @Override protected void onPause(){if(work!=null)work.evaluateJavascript("window.ColorLensNotebook?.flush().catch(()=>{})",null);super.onPause();}
    @Override protected void onDestroy(){
        if(link!=null)link.close();
        if(work!=null)work.destroy();if(report!=null)report.destroy();
        io.execute(()->{if(store!=null)store.close();clear();});io.shutdown();super.onDestroy();
    }
    @Override public void onRequestPermissionsResult(int code,String[] names,int[] grants){
        super.onRequestPermissionsResult(code,names,grants);
        if(code==706){if(grants.length>0&&grants[0]==0)capture();else{selected(null);say("未授权相机，您仍可从相册导入。");}return;}if(link!=null)link.permission(code,grants);
    }
    private void selected(Uri[] uris){if(chooser!=null){ValueCallback<Uri[]> cb=chooser;chooser=null;cb.onReceiveValue(uris);}}
    private void capture(){
        if(checkSelfPermission(android.Manifest.permission.CAMERA)!=0){requestPermissions(new String[]{android.Manifest.permission.CAMERA},706);return;}
        try{
            File dir=new File(getCacheDir(),"captures");dir.mkdirs();
            camera=File.createTempFile("lens-",".jpg",dir);
            Uri uri=FileProvider.getUriForFile(this,getPackageName()+".camera",camera);
            Intent intent=new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT,uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            intent.setClipData(ClipData.newRawUri("photo",uri));startActivityForResult(intent,CAPTURE);
        }catch(Exception e){say("相机不可用，请从相册选择。");selected(null);}
    }
    private void pick(boolean images,boolean multiple){
        try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(images?"image/*":"*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,multiple),INPUT);}
        catch(Exception e){say("没有可用的文件选择器");selected(null);}
    }
    private boolean external(Uri uri){return uri!=null&&"content".equals(uri.getScheme())&&!Objects.equals(uri.getAuthority(),getPackageName()+".camera");}
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(link!=null&&link.scanned(request,result,data))return;
        Uri uri=result==RESULT_OK&&data!=null?data.getData():null;
        if(request==INPUT){
            ArrayList<Uri> selected=new ArrayList<>();
            if(external(uri))selected.add(uri);
            if(result==RESULT_OK&&data!=null&&data.getClipData()!=null){
                ClipData list=data.getClipData();
                for(int i=0;i<list.getItemCount();i++){
                    Uri u=list.getItemAt(i).getUri();if(external(u)&&!selected.contains(u))selected.add(u);
                }
            }
            selected(selected.isEmpty()?null:selected.toArray(new Uri[0]));
        }else if(request==CAPTURE){
            selected(result==RESULT_OK&&camera!=null&&camera.length()>0?new Uri[]{FileProvider.getUriForFile(this,getPackageName()+".camera",camera)}:null);
        }else if(request==OUTPUT){
            if(!external(uri)||staged==null){completed("已取消导出");return;}
            io.execute(()->{
                try(InputStream in=new FileInputStream(staged);OutputStream out=getContentResolver().openOutputStream(uri,"wt")){
                    if(out==null)throw new IOException();LabStore.copy(in,out);
                }catch(Exception e){completed("导出中断，请检查保存位置并重新导出");return;}
                completed("已保存 "+name);
            });
        }else if(request==RESTORE&&external(uri))restore(uri);
    }
    private void restore(Uri uri){
        if(switching||exporting)return;
        switching=true;
        io.execute(()->{
            File candidate=new File(getFilesDir(),"restore-"+UUID.randomUUID()+".sqlite");
            try{
                try(InputStream in=getContentResolver().openInputStream(uri);FileOutputStream out=new FileOutputStream(candidate)){
                    LabStore.copy(in,out);out.getFD().sync();
                }
                String summary=store.verify(candidate);
                runOnUiThread(()->new AlertDialog.Builder(this).setTitle("切换至备份中的实验库？").setMessage(summary+"。将替换现有工作区，不合并数据。请先将当前库另存到独立位置。只使用自己创建的可信备份。").setCancelable(false).setNegativeButton("取消",(d,v)->{candidate.delete();switching=false;}).setPositiveButton("恢复并重启",(d,v)->{
                    root.setVisibility(View.INVISIBLE);
                    io.execute(()->{
                        try{store.replace(candidate);say("已恢复，请核对记录和附件");runOnUiThread(this::recreate);}
                        catch(Exception e){say("切换失败，请保留现有资料");runOnUiThread(()->root.setVisibility(View.VISIBLE));}
                        finally{switching=false;candidate.delete();}
                    });
                }).show());
            }catch(Exception e){candidate.delete();switching=false;say("校验失败，请使用同版本的完整 SQLite 备份");}
        });
    }
    private synchronized boolean reserve(WebView owner,String filename)throws IOException{
        if(exporting||switching)return false;
        staged=File.createTempFile("export-",".tmp",getCacheDir());
        origin=owner;name=new File(filename).getName();exporting=true;return true;
    }
    private synchronized void clear(){
        try{if(stream!=null)stream.close();}catch(IOException ignored){}
        if(staged!=null)staged.delete();staged=null;stream=null;exporting=false;
    }
    private void completed(String message){
        WebView owner=origin;clear();say(message);
        runOnUiThread(()->{if(!isDestroyed()&&owner!=null&&(owner==work||owner==report))owner.evaluateJavascript("window.labSaved?.()",null);});
    }
    private void destination(){
        runOnUiThread(()->{
            try{startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/octet-stream").addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,name),OUTPUT);}
            catch(Exception e){completed("没有可用的保存位置");}
        });
    }
    private final class Device {
        private final WebView owner;
        Device(WebView view){owner=view;}
        @JavascriptInterface public boolean debug(){return debug;}
        @JavascriptInterface public String database(String operation,String payload){
            try{return store.execute(operation,payload);}
            catch(Exception e){if(debug)Log.e("LensQA","Operation failed",e);return "{\"error\":"+JSONObject.quote(String.valueOf(e.getMessage()))+"}";}
        }
        @JavascriptInterface public void notify(String message){say(message);}
        @JavascriptInterface public void field(){runOnUiThread(MainActivity.this::legacy);}
        @JavascriptInterface public void report(String id){if(id.matches("[a-f0-9]{32}"))runOnUiThread(()->{if(report==null)report=web("/report.html#"+id);});}
        @JavascriptInterface public void closeReport(){runOnUiThread(()->{if(owner==report)goBack();});}
        @JavascriptInterface public void printReport(){runOnUiThread(()->{
            try{((PrintManager)getSystemService(PRINT_SERVICE)).print("镜析实验报告",owner.createPrintDocumentAdapter("镜析实验报告"),null);}
            catch(Exception e){say("打印服务不可用，请尝试另存为 HTML");}
        });}
        @JavascriptInterface public void backup(){
            try{
                if(!reserve(owner,"ColorLens-Lab-"+System.currentTimeMillis()+".sqlite")){say("请先完成当前导出");return;}
                io.execute(()->{try{String summary=store.snapshot(staged);say("备份已校验，"+summary);destination();}catch(Exception e){if(debug)Log.e("LensQA","backup",e);completed("备份失败，请检查空间和实验库完整性");}});
            }catch(Exception e){say("暂时无法创建备份");}
        }
        @JavascriptInterface public void restore(){runOnUiThread(()->{
            try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),RESTORE);}
            catch(Exception e){say("无法打开备份");}
        });}
        @JavascriptInterface public boolean begin(String filename,long size){
            try{
                if(!reserve(owner,filename))return false;
                length=size;stream=new FileOutputStream(staged);return true;
            }catch(Exception e){clear();return false;}
        }
        @JavascriptInterface public boolean append(String chunk){
            try{if(stream==null||owner!=origin)return false;stream.write(Base64.decode(chunk,Base64.NO_WRAP));return true;}
            catch(Exception e){return false;}
        }
        @JavascriptInterface public boolean finish(){
            try{if(stream==null||owner!=origin)return false;stream.close();stream=null;if(staged.length()!=length){clear();return false;}destination();return true;}
            catch(Exception e){return false;}
        }
        @JavascriptInterface public void cancel(){if(owner==origin&&stream!=null)clear();}
    }
}

