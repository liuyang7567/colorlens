package cn.colorlens.field;

import android.content.Context;
import android.graphics.*;
import android.net.Uri;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;

/** One private immutable file per save. Metadata and original bytes are committed together. */
final class ExperimentStore {
    private static final int MAX_BYTES=48*1024*1024;
    private final Context app;
    private final File root,cache;
    ExperimentStore(Context c){
        app=c.getApplicationContext();root=new File(app.getFilesDir(),"experiments");root.mkdirs();
        cache=new File(app.getCacheDir(),"field");cache.mkdirs();
    }
    static final class Entry {
        final File file;
        final String title,source;
        final int count;
        final long time;
        Entry(File f,JSONObject m)throws Exception{
            file=f; title=m==null?"记录损坏":m.getString("title");
            source=m==null?"无法解析":m.getBoolean("simulated")?"教学模拟数据 · SIMULATED":m.getString("source");
            count=m==null?-1:m.getJSONArray("regions").length(); time=m==null?f.lastModified():m.getLong("savedMs");
        }
    }
    void prune(){
        long cutoff=System.currentTimeMillis()-86400000L;
        for(File dir:new File[]{cache,new File(app.getCacheDir(),"captures"),root}){
            File[] all=dir.listFiles(); if(all==null)continue;
            for(File f:all)if(f.isFile()&&f.lastModified()<cutoff&&(dir!=root||f.getName().endsWith(".part")))f.delete();
        }
    }
    File cameraFile()throws IOException{
        File camera=new File(app.getCacheDir(),"captures");camera.mkdirs();return File.createTempFile("capture-",".jpg",camera);
    }
    File cameraFile(String name){return new File(new File(app.getCacheDir(),"captures"),new File(name).getName());}
    static String transfer(InputStream in,OutputStream out)throws Exception{
        if(in==null)throw new IOException();
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        int total=0,n;byte[] b=new byte[32768];
        while((n=in.read(b))!=-1){
            if(Thread.interrupted())throw new InterruptedIOException();
            if((total+=n)>MAX_BYTES)throw new IllegalArgumentException("图像超过 48 MiB，请先裁剪");
            if(out!=null)out.write(b,0,n); digest.update(b,0,n);
        }
        if(total==0)throw new IllegalArgumentException("没有读取到照片，请重新选择");
        StringBuilder hex=new StringBuilder();for(byte v:digest.digest())hex.append(String.format(Locale.ROOT,"%02x",v&255));
        return hex.toString();
    }
    static Bitmap decode(File f)throws Exception{
        Bitmap b=ImageDecoder.decodeBitmap(ImageDecoder.createSource(f),(d,info,src)->{
            int w=info.getSize().getWidth(),h=info.getSize().getHeight();
            if(info.isAnimated())throw new IllegalArgumentException("请选择静态图像");
            if(w>8192||h>8192||(long)w*h>20000000L)throw new IllegalArgumentException("请裁剪至 2000 万像素以内，单边不超过 8192 像素");
            d.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);d.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB));
        });
        if(b.getColorSpace()==null||!b.getColorSpace().isSrgb())throw new IllegalArgumentException("系统未能解码为 sRGB，请转换后重试");
        b.setDensity(Bitmap.DENSITY_NONE);return b;
    }
    Study load(InputStream stream,String source,String title, JSONObject meta)throws Exception{
        File f=null;boolean ok=false;
        try(InputStream in=stream){
            f=File.createTempFile("frame-",".img",cache);
            String sha;try(OutputStream out=new FileOutputStream(f)){sha=transfer(in,out);}
            Study s=new Study(decode(f),f,sha,source,title);
            if(meta!=null)s.restore(meta);else if(source.equals("示例"))s.example();
            s.measure();ok=true;return s;
        }finally{if(!ok&&f!=null)f.delete();}
    }
    Study resume(String name,JSONObject meta)throws Exception{
        return load(new FileInputStream(new File(cache,new File(name).getName())),meta.getString("source"),meta.getString("title"),meta);
    }
    Study importPhoto(Uri u,File shot,String title)throws Exception{
        if(shot!=null){try{return load(new FileInputStream(shot),"相机",title,null);}finally{shot.delete();}}
        if(u!=null)return load(app.getContentResolver().openInputStream(u),"文件",title,null);
        return load(app.getAssets().open("five.png"),"示例","五管显色对照",null);
    }
    void save(Study s)throws Exception{
        s.saved=System.currentTimeMillis();
        File f=File.createTempFile("study-",".part",root);
        try{
            try(FileOutputStream fos=new FileOutputStream(f);DataOutputStream out=new DataOutputStream(fos);InputStream in=new FileInputStream(s.original)){
                byte[] json=Report.json(s).toString().getBytes(StandardCharsets.UTF_8);
                out.writeInt(json.length);out.write(json);
                if(!s.sha.equals(transfer(in,out)))throw new IOException();
                out.flush();fos.getFD().sync();
            }
            if(!f.renameTo(new File(root,UUID.randomUUID()+".clfield")))throw new IOException();
            s.dirty=false;
        }finally{f.delete();}
    }
    static JSONObject header(DataInputStream in)throws Exception{
        int n=in.readInt();if(n<1||n>256*1024)throw new IOException();byte[] j=new byte[n];in.readFully(j);
        return new JSONObject(new String(j,StandardCharsets.UTF_8));
    }
    List<Entry> history()throws Exception{
        List<Entry> entries=new ArrayList<>();File[] files=root.listFiles((d,n)->n.endsWith(".clfield"));
        if(files==null)throw new IOException();
        for(File f:files){try(DataInputStream in=new DataInputStream(new FileInputStream(f))){entries.add(new Entry(f,header(in)));}
            catch(Exception ex){entries.add(new Entry(f,null));}}
        entries.sort((a,b)->Long.compare(b.time,a.time));return entries;
    }
    Study open(Entry entry)throws Exception{
        try(DataInputStream in=new DataInputStream(new FileInputStream(entry.file))){
            JSONObject m=header(in);return load(in,m.getString("source"),m.getString("title"),m);
        }
    }
    void export(Study s, Uri uri,boolean csv)throws Exception{
        String data=csv?Report.csv(s):Report.json(s).toString(2);
        try(OutputStream out=app.getContentResolver().openOutputStream(uri,"wt")){
            if(out==null)throw new IOException();out.write(data.getBytes(StandardCharsets.UTF_8));
        }
    }
}
