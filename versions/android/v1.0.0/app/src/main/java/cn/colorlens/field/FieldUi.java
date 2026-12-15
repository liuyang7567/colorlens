package cn.colorlens.field;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.*;
import android.graphics.drawable.*;
import android.text.TextUtils;
import android.view.*;
import android.widget.*;
import java.util.Locale;

/** Small phone-first layout vocabulary. Dimensions in dp, fonts in sp. */
abstract class FieldUi extends Activity {
    static final int PAPER=0xfff1f5f5,INK=0xff123544,MUTE=0xff4c6571,TEAL=0xff00655f,LIGHT=0xffd5f1eb,
        NAVY=0xff103646, WHITE=Color.WHITE,LINE=0xffdce6e8,AMBER=0xff8b4b10, DANGER=0xffaa3630;
    static final int FILL=-1, WRAP=-2;
    int dp(float n){return Math.round(n*getResources().getDisplayMetrics().density);}
    String fmt(String s,Object... args){return String.format(Locale.ROOT,s,args);}
    void pad(View v,int x,int y){v.setPadding(dp(x),dp(y),dp(x),dp(y));}
    <V extends View> V put(LinearLayout parent,V child,int w,int h,float weight){
        parent.addView(child,new LinearLayout.LayoutParams(w>0?dp(w):w,h>0?dp(h):h,weight));return child;
    }
    <V extends View> V add(LinearLayout parent,V child){return put(parent,child,FILL,WRAP,0);}
    void gap(LinearLayout p,int n){put(p,new Space(this),n,n,0);}
    LinearLayout col(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l;}
    LinearLayout row(){LinearLayout l=new LinearLayout(this);l.setGravity(Gravity.CENTER_VERTICAL);return l;}
    LinearLayout line(LinearLayout p){return add(p,row());}
    GradientDrawable round(int color,int radius){GradientDrawable g=new GradientDrawable();g.setColor(color);g.setCornerRadius(dp(radius));return g;}
    LinearLayout sheet(LinearLayout p){LinearLayout l=add(p,col());pad(l,14,14);l.setBackground(round(WHITE,16));return l;}
    TextView text(String t,float size,int fg,boolean bold){
        TextView v=new TextView(this);v.setText(t);v.setTextSize(size);v.setTextColor(fg);v.setGravity(Gravity.CENTER_VERTICAL);
        v.setIncludeFontPadding(false);v.setLineSpacing(dp(2),1);if(bold)v.setTypeface(Typeface.DEFAULT_BOLD);return v;
    }
    TextView label(LinearLayout p,String t,float size,int fg,boolean bold){return add(p,text(t,size,fg,bold));}
    void note(LinearLayout p,String t){label(p,t,13,MUTE,false).setLineSpacing(dp(4),1);}
    TextView wide(LinearLayout p,String t,float size,int color,boolean bold){return put(p,text(t,size,color,bold),0,WRAP,1);}
    TextView button(String t,int color,int bg,Runnable click){
        TextView v=text(t,14,color,true);v.setGravity(Gravity.CENTER);v.setMinHeight(dp(44));pad(v,5,3);
        v.setBackground(new RippleDrawable(ColorStateList.valueOf(0x3071b9bb),round(bg,11),round(WHITE,11)));
        v.setOnClickListener(a->click.run());v.setFocusable(true);
        v.setAccessibilityDelegate(new View.AccessibilityDelegate(){@Override public void onInitializeAccessibilityNodeInfo(View host,android.view.accessibility.AccessibilityNodeInfo info){super.onInitializeAccessibilityNodeInfo(host,info);info.setClassName("android.widget.Button");}});
        return v;
    }
    TextView action(LinearLayout p,String t,boolean primary,Runnable click){
        return put(p,button(t,primary?WHITE:TEAL,primary?TEAL:WHITE,click),0,WRAP,1);
    }
    void divider(LinearLayout p){gap(p,10);put(p,new View(this),FILL,1,0).setBackgroundColor(LINE);gap(p,10);}
    void pill(LinearLayout p,String t,int fg,int bg){TextView v=put(p,text(t,11,fg,true),WRAP,WRAP,0);v.setBackground(round(bg,6));pad(v,7,5);}
    void swatch(LinearLayout p,int color,int size){View v=put(p,new View(this),size,size,0);GradientDrawable g=round(color,9);g.setStroke(dp(1),0x18000000);v.setBackground(g);gap(p,10);}
    void oneLine(TextView t){t.setSingleLine();t.setEllipsize(TextUtils.TruncateAt.END);}
    HorizontalScrollView strip(LinearLayout p,LinearLayout content){HorizontalScrollView h=add(p,new HorizontalScrollView(this));h.setHorizontalScrollBarEnabled(false);h.addView(content);return h;}
    void metric(LinearLayout p,String name,String value){
        LinearLayout l=line(p);pad(l,0,3);put(l,text(name,13,MUTE,false),52,WRAP,0);
        TextView v=wide(l,value,14,INK,false);v.setTypeface(Typeface.MONOSPACE);
    }
    class Marker extends View {
        final int kind,color;final Paint pen=new Paint(Paint.ANTI_ALIAS_FLAG);
        Marker(int type,int col){super(FieldUi.this);kind=type;color=col;}
        @Override protected void onDraw(Canvas c){
            c.scale(getWidth()/24f,getHeight()/24f);pen.setColor(color);pen.setStyle(Paint.Style.STROKE);pen.setStrokeWidth(1.75f);pen.setStrokeCap(Paint.Cap.ROUND);
            if(kind==0){c.drawCircle(12,12,8,pen);c.drawCircle(12,12,3,pen);c.drawLines(new float[]{12,1,12,5,12,19,12,23,1,12,5,12,19,12,23,12},pen);}
            if(kind==1){c.drawLines(new float[]{3,20,21,20,6,15,6,11,12,15,12,4,18,15,18,8},pen);}
            if(kind==2){c.drawRoundRect(5,3,20,21,3,3,pen);c.drawLines(new float[]{9,3,9,21,12,9,16,9,12,13,15,13},pen);}
        }
    }
}

