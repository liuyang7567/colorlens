package cn.colorlens.field;

import android.content.Context;
import android.graphics.*;
import android.view.*;
import static cn.colorlens.field.ColorEngine.Region;
import static java.lang.Math.*;

/** All annotations live in the source pixel coordinate system. No screen sampling. */
final class PhotoCanvas extends View {
    interface Listener {void select(int id);void create(int x,int y,int w,int h);void feedback(String text);}
    static final class Viewport {float scale=1,x=.5f,y=.5f;void reset(){scale=1;x=y=.5f;}}
    final Study study;
    final Listener listener;
    final Paint p=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
    final ScaleGestureDetector pinch;
    final Viewport view;
    final float density;
    final int W,H,tool;
    float s,left,top,downX,downY,lastX,lastY;
    int sx,sy,ex,ey;
    boolean multi,drag,inside;
    PhotoCanvas(Context context,Study study,Viewport view,int tool,Listener listener){
        super(context); this.study=study; this.view=view; this.tool=tool; this.listener=listener;
        W=study.photo.getWidth();H=study.photo.getHeight();density=getResources().getDisplayMetrics().density;
        setContentDescription("取样画布，双指缩放，移动模式下拖动照片。可在下方输入像素坐标。");
        setClickable(true);setBackgroundColor(0xff142c36);
        pinch=new ScaleGestureDetector(context,new ScaleGestureDetector.SimpleOnScaleGestureListener(){
            @Override public boolean onScale(ScaleGestureDetector d){
                float fx=d.getFocusX(),fy=d.getFocusY(),x=(fx-left)/s,y=(fy-top)/s;
                view.scale=max(1,min(16,view.scale*d.getScaleFactor()));layoutPhoto();
                view.x=(x+(getWidth()/2f-fx)/s)/W;view.y=(y+(getHeight()/2f-fy)/s)/H;
                layoutPhoto();invalidate();return true;
            }
        });pinch.setQuickScaleEnabled(false);
    }
    void layoutPhoto(){
        int w=getWidth(),h=getHeight();s=min((float)w/W,(float)h/H)*view.scale;
        if(s<=0)return;
        left=W*s<=w?(w-W*s)/2:max(w-W*s,min(0,w/2f-view.x*W*s));
        top=H*s<=h?(h-H*s)/2:max(h-H*s,min(0,h/2f-view.y*H*s));
        view.x=(w/2f-left)/(W*s);view.y=(h/2f-top)/(H*s);
    }
    @Override protected void onSizeChanged(int w,int h,int ow,int oh){layoutPhoto();}
    @Override protected void onDraw(Canvas c){
        super.onDraw(c);layoutPhoto();
        p.setStyle(Paint.Style.FILL);p.setColor(Color.WHITE);
        c.drawBitmap(study.photo,null,new RectF(left,top,left+s*W,top+s*H),p);
        for(Region r:study.regions)if(r.id!=study.selected)region(c,r);
        if(study.active()!=null)region(c,study.active());
        if(inside&&tool!=0&&drag&&!multi){
            Rect box=box();RectF f=screen(box.left,box.top,box.width(),box.height());
            outline(c,f,tool==2,0xff00ffcc,2);
            badge(c,box.width()+" × "+box.height()+" px",f.left,f.top-2*density,0xff0a3742);
        }
        if(view.scale>1.01)badge(c,String.format(java.util.Locale.ROOT,"%.1f×",view.scale),6*density,getHeight()-6*density,0xcc152e39);
    }
    RectF screen(int x,int y,int w,int h){return new RectF(left+s*x,top+s*y,left+s*(x+w),top+s*(y+h));}
    void region(Canvas c,Region r){
        RectF f=screen(r.x,r.y,r.w,r.h);if(!RectF.intersects(f,new RectF(0,0,getWidth(),getHeight())))return;
        boolean active=r.id==study.selected;
        int color=!study.valid(r.id)?0xffff9858:active?0xff22f0d4:Color.WHITE;
        outline(c,f,r.circle,color,active?2:1);
        if(active){
            p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(density*.8f);p.setColor(0xd5ffffff);
            p.setPathEffect(new DashPathEffect(new float[]{3*density,2*density},0));
            RectF inset=screen(r.x+r.dx(),r.y+r.dy(),r.w-2*r.dx(),r.h-2*r.dy());
            if(r.circle)c.drawOval(inset,p);else c.drawRect(inset,p);p.setPathEffect(null);
        }
        badge(c,"R"+r.id,f.centerX()-13*density,f.top-2*density,active?0xff00635e:0xe4213542);
    }
    void outline(Canvas c,RectF f,boolean circle,int color,float weight){
        p.setStyle(Paint.Style.STROKE);
        for(int step=1;step>=0;step--){
            p.setStrokeWidth(density*(weight+step*1.4f));p.setColor(step==0?color:0x99051d27);
            if(circle)c.drawOval(f,p);else c.drawRect(f,p);
        }
    }
    void badge(Canvas c,String text,float x,float y,int bg){
        p.setStyle(Paint.Style.FILL);p.setTextSize(11*density);p.setTypeface(Typeface.DEFAULT_BOLD);
        float w=p.measureText(text)+12*density,h=19*density;
        x=max(0,min(getWidth()-w,x));y=max(h,min(getHeight(),y));
        p.setColor(bg);c.drawRoundRect(x,y-h,x+w,y,4*density,4*density,p);
        p.setColor(Color.WHITE);c.drawText(text,x+6*density,y-5*density,p);
    }
    Rect box(){
        int x=ex,y=ey;
        if(tool==2){int edge=min(abs(ex-sx),abs(ey-sy));x=sx+Integer.signum(ex-sx)*edge;y=sy+Integer.signum(ey-sy)*edge;}
        return new Rect(min(sx,x),min(sy,y),max(sx,x),max(sy,y));
    }
    @Override public boolean performClick(){super.performClick();return true;}
    @Override public boolean onTouchEvent(MotionEvent e){
        int action=e.getActionMasked();float x=e.getX(),y=e.getY();
        if(action==MotionEvent.ACTION_DOWN){
            getParent().requestDisallowInterceptTouchEvent(true);multi=drag=false;
            downX=lastX=x;downY=lastY=y;sx=round((x-left)/s);sy=round((y-top)/s);
            inside=sx>=0&&sy>=0&&sx<=W&&sy<=H;
        }
        if(e.getPointerCount()>1)multi=true;
        pinch.onTouchEvent(e);
        ex=min(W,max(0,round((x-left)/s)));ey=min(H,max(0,round((y-top)/s)));
        if(!multi&&hypot(x-downX,y-downY)>4*density)drag=true;
        if(!multi&&drag&&tool==0&&action==MotionEvent.ACTION_MOVE){
            view.x-=(x-lastX)/(s*W);view.y-=(y-lastY)/(s*H);layoutPhoto();
        }
        lastX=x;lastY=y;
        if(action==MotionEvent.ACTION_UP||action==MotionEvent.ACTION_CANCEL){
            getParent().requestDisallowInterceptTouchEvent(false);
            if(action==MotionEvent.ACTION_UP&&!multi){
                if(!drag){
                    performClick();
                    for(int i=study.regions.size()-1;i>=0;i--){Region r=study.regions.get(i);
                        if(r.contains((x-left)/s,(y-top)/s)){listener.select(r.id);return true;}}
                    listener.feedback(tool==0?"双指放大后可拖动，选矩形或圆形开始取样":"沿选区对角线拖动，也可输入坐标");
                }else if(tool!=0&&inside){
                    Rect f=box();if(f.isEmpty())listener.feedback("请沿对角线拖动");else listener.create(f.left,f.top,f.width(),f.height());
                }
            }
            drag=inside=false;
        }
        invalidate();return true;
    }
}
