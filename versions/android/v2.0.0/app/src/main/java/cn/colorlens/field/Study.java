package cn.colorlens.field;

import android.graphics.Bitmap;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.File;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Locale;
import static cn.colorlens.field.ColorEngine.*;

/** Editable scene. Copies share the read-only photo and completed measurements. */
final class Study {
    static final String SAMPLE_SHA="f13d44b7d5bce0b611a93b6f6922bb781ef4166bcd05287f02309c7e5ab4c691";
    static final int MAX_ROIS=24;
    final Bitmap photo;
    final File original;
    final String sha, source;
    final boolean simulated;
    final ArrayList<Region> regions = new ArrayList<>();
    final HashMap<Integer,Reading> readings = new HashMap<>();
    String title;
    int selected, control, next=1;
    long created=System.currentTimeMillis(), saved;
    boolean dirty=true;

    Study(Bitmap photo, File original, String sha, String source, String title) {
        this.photo=photo; this.original=original; this.sha=sha; this.source=source; this.title=title;
        simulated=SAMPLE_SHA.equals(sha)||source.equals("示例");
    }
    Study copy(){
        Study s=new Study(photo,original,sha,source,title);
        s.regions.addAll(regions); s.readings.putAll(readings);
        s.control=control; s.selected=selected; s.next=next; s.created=created; s.saved=saved; s.dirty=dirty;
        return s;
    }
    void example(){
        for(int i=0;i<5;i++) add(191+i*247,410,68,180,false);
        selected=1;
    }
    Region active(){for(Region r:regions)if(r.id==selected)return r; return null;}
    String label(){return simulated?"教学模拟数据 · SIMULATED":source+" · 本机图像";}
    void add(int x,int y,int w,int h,boolean circle){
        if(regions.size()>=MAX_ROIS)throw new IllegalArgumentException("每张图最多 24 区");
        Region r=new Region(next,"样本 "+next,x,y,w,h,circle);
        if(!r.fits(photo.getWidth(),photo.getHeight()))throw new IllegalArgumentException("选区超出图像");
        if((long)w*h>MAX_AREA)throw new IllegalArgumentException("请缩小选区，外框最多 200 万像素");
        regions.add(r); selected=next++; dirty=true;
    }
    void remove(){
        regions.remove(active()); readings.remove(selected);
        if(selected==control)control=0;
        selected=regions.isEmpty()?0:regions.get(regions.size()-1).id;
        chooseControl(); dirty=true;
    }
    void rename(String name){
        Region r=active();
        regions.set(regions.indexOf(r),new Region(r.id,name,r.x,r.y,r.w,r.h,r.circle)); dirty=true;
    }
    boolean valid(int id){Reading value=readings.get(id);return value!=null&&value.valid();}
    void chooseControl(){
        if(valid(control))return;
        control=0;
        for(Region r:regions)if(valid(r.id)){control=r.id;break;}
    }
    void measure(){
        for(Region r:regions){
            if(readings.containsKey(r.id))continue;
            int dx=r.dx(),dy=r.dy(),w=r.w-2*dx,h=r.h-2*dy;
            int[] data=new int[w*h];
            photo.getPixels(data,0,w,r.x+dx,r.y+dy,w,h);
            readings.put(r.id,evaluate(data,w,h,r.circle));
        }
        chooseControl();
    }
    Double delta(int a,int b){return valid(a)&&valid(b)?de00(readings.get(a).lab,readings.get(b).lab):null;}
    String distance(int a,int b){Double d=delta(a,b);return d==null?"—":String.format(Locale.ROOT,"%.4f",d);}
    String nearest(){
        double best=Double.POSITIVE_INFINITY; String pair="至少需要两个有效选区";
        for(Region a:regions)for(Region b:regions)if(a.id<b.id){
            Double d=delta(a.id,b.id);
            if(d!=null&&d<best){best=d; pair="R"+a.id+" 与 R"+b.id+"     ΔE₀₀  "+distance(a.id,b.id);}
        }
        return pair;
    }
    JSONObject metadata() throws JSONException {
        JSONArray boxes=new JSONArray();
        for(Region r:regions)boxes.put(new JSONObject().put("id",r.id).put("name",r.name).put("x",r.x).put("y",r.y)
            .put("w",r.w).put("h",r.h).put("circle",r.circle));
        return new JSONObject().put("format","ColorLensField/1").put("version","1.0.0").put("title",title)
            .put("source",source).put("simulated",simulated).put("imageSha256",sha)
            .put("width",photo.getWidth()).put("height",photo.getHeight()).put("createdMs",created).put("savedMs",saved)
            .put("control",control).put("selected",selected).put("next",next).put("regions",boxes);
    }
    void restore(JSONObject j)throws JSONException {
        if(!j.getString("format").equals("ColorLensField/1")||!sha.equals(j.getString("imageSha256"))||
           photo.getWidth()!=j.getInt("width")||photo.getHeight()!=j.getInt("height"))throw new IllegalArgumentException("记录与图像不匹配");
        JSONArray boxes=j.getJSONArray("regions");
        for(int i=0;i<boxes.length();i++){
            JSONObject box=boxes.getJSONObject(i); next=box.getInt("id");
            add(box.getInt("x"),box.getInt("y"),box.getInt("w"),box.getInt("h"),box.getBoolean("circle"));
            rename(box.getString("name"));
        }
        selected=j.getInt("selected"); control=j.getInt("control"); next=j.getInt("next");
        created=j.getLong("createdMs"); saved=j.getLong("savedMs"); dirty=false;
    }
}
