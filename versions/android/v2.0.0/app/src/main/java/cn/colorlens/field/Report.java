package cn.colorlens.field;

import org.json.JSONArray;
import org.json.JSONObject;
import static cn.colorlens.field.ColorEngine.*;

/** Machine-readable reports never embed image bytes, paths, EXIF or location. */
final class Report {
    static JSONObject json(Study s)throws Exception{
        JSONObject out=s.metadata().put("basis","sRGB D65/2°; per-channel medians; CIEDE2000 k=1; relative only")
            .put("insetFraction",0.1).put("minPixels",MIN_COUNT).put("label",s.label());
        JSONArray readings=new JSONArray(), matrix=new JSONArray();
        for(Region r:s.regions){
            Reading v=s.readings.get(r.id);
            JSONObject item=new JSONObject().put("id","R"+r.id).put("pixels",v.count).put("valid",v.valid()).put("quality",v.quality);
            item.put("sample_bounds",new JSONArray(new int[]{r.x+r.dx(),r.y+r.dy(),r.x+r.w-r.dx(),r.y+r.h-r.dy()}));
            if(v.valid())item.put("rgb",new JSONArray(v.rgb)).put("lab",new JSONArray(v.lab)).put("hsv",new JSONArray(v.hsv))
                .put("spread",v.spread).put("clipped",v.clipped).put("dark",v.dark).put("sharpness",v.sharpness)
                .put("delta_e",s.delta(r.id,s.control));
            readings.put(item);JSONArray row=new JSONArray();
            for(Region b:s.regions){Double d=s.delta(r.id,b.id);row.put(d==null?JSONObject.NULL:d);}matrix.put(row);
        }
        return out.put("readings",readings).put("delta_e_matrix",matrix);
    }
    static String quote(String s){
        // Defuse formulas, including names prefixed with whitespace.
        String t=s.trim();if(!t.isEmpty()&&"@=+-\uFF1D\uFF0B\uFF0D\uFF20".indexOf(t.charAt(0))>=0)s="'"+s;
        return "\""+s.replace("\"","\"\"")+"\"";
    }
    static String csv(Study s){
        StringBuilder out=new StringBuilder("\ufefftitle,source,sha256,control,id,name,shape,x,y,width,height,inset,min_pixels,pixels,valid,R,G,B,L*,a*,b*,H_deg,S_pct,V_pct,DE00,spread,clipped,dark,sharpness,quality\r\n");
        for(Region r:s.regions){
            Reading v=s.readings.get(r.id);
            out.append(quote(s.title)).append(',').append(quote(s.label())).append(',').append(s.sha).append(',')
                .append(s.control==0?"":"R"+s.control).append(",R").append(r.id).append(',').append(quote(r.name)).append(',')
                .append(r.circle?"circle":"rect").append(',').append(r.x).append(',').append(r.y).append(',').append(r.w).append(',').append(r.h)
                .append(",0.1,400,").append(v.count).append(',').append(v.valid()).append(',');
            if(v.valid()){
                for(double[] v3:new double[][]{v.rgb,v.lab,v.hsv})for(double n:v3)out.append(n).append(',');
                out.append(s.distance(r.id,s.control)).append(',').append(v.spread).append(',').append(v.clipped).append(',').append(v.dark).append(',').append(v.sharpness).append(',');
            }else out.append(",,,,,,,,,,,,,,");
            out.append(quote(v.quality)).append("\r\n");
        }
        return out.toString();
    }
}
