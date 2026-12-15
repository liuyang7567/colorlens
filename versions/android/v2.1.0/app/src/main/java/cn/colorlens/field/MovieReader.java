package cn.colorlens.field;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;

/** Read only the document explicitly returned by the system picker. No persistent grants. */
final class MovieReader {
    private final Activity activity;
    private Uri selected;
    private long duration;
    private int width,height;
    MovieReader(Activity activity){this.activity=activity;}
    void clear(){selected=null;duration=0;}
    JSONObject open(Intent data)throws Exception{
        clear();Uri uri=data.getData();
        if(uri==null||!"content".equals(uri.getScheme())||activity.getPackageName().concat(".camera").equals(uri.getAuthority()))throw new IOException();
        String name="本机录像";long size=-1;
        try(var c=activity.getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){
            if(c!=null&&c.moveToFirst()){name=c.getString(0);size=c.getLong(1);}
        }
        try(var media=new MediaMetadataRetriever()){
            media.setDataSource(activity,uri);
            duration=Long.parseLong(media.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
            width=Integer.parseInt(media.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
            height=Integer.parseInt(media.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
            if(duration<=0||width<9||height<9||(long)width*height>35000000)throw new IOException();
        }
        selected=uri;
        return new JSONObject().put("duration",duration).put("name",name).put("bytes",size).put("originalWidth",width).put("originalHeight",height);
    }
    JSONObject read(long requested,boolean preview)throws Exception{
        if(selected==null)throw new IOException();
        long millis=Math.max(0,Math.min(duration-1,requested));
        int bound=preview?480:1920;
        try(var media=new MediaMetadataRetriever()){
            media.setDataSource(activity,selected);
            Bitmap image=media.getScaledFrameAtTime(millis*1000L,MediaMetadataRetriever.OPTION_CLOSEST,Math.min(bound,Math.max(width,height)),Math.min(bound,Math.max(width,height)));
            if(image==null)throw new IOException();
            try{
                ByteArrayOutputStream bytes=new ByteArrayOutputStream();
                if(!image.compress(preview?Bitmap.CompressFormat.JPEG:Bitmap.CompressFormat.PNG,preview?85:100,bytes)||bytes.size()>16000000)throw new IOException();
                return new JSONObject().put("millis",millis).put("base64",Base64.encodeToString(bytes.toByteArray(),Base64.NO_WRAP));
            }finally{image.recycle();}
        }
    }
}
