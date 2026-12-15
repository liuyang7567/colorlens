package cn.colorlens.field;

import java.util.Arrays;
import static java.lang.Math.*;

/** ColorLens Field, D65/2°. Operates on unscaled, orientation-corrected sRGB pixels. */
final class ColorEngine {
    private ColorEngine() {}
    static final int MAX_AREA=2_000_000;
    static final int MIN_COUNT=400;
    static final double[] LINEAR=new double[256];
    static {
        for(int i=0;i<256;i++){
            double u=i/255.; LINEAR[i]=u>.04045?pow((u+.055)/1.055,2.4):u/12.92;
        }
    }
    static final class Region {
        final int id,x,y,w,h;
        final boolean circle;
        final String name;
        Region(int id,String name,int x,int y,int w,int h,boolean circle){
            if(id<=0||x<0||y<0||w<1||h<1||circle&&w!=h||name.isEmpty())throw new IllegalArgumentException("无效选区");
            this.id=id; this.name=name; this.x=x; this.y=y; this.w=w; this.h=h; this.circle=circle;
        }
        int dx(){return w/10;}
        int dy(){return h/10;}
        boolean fits(int width,int height){return x<=width-w && y<=height-h;}
        boolean contains(float px,float py){
            if(px<x||px>=x+w||py<y||py>=y+h)return false;
            return !circle||hypot(px-x-w/2.,py-y-h/2.)<=w/2.;
        }
    }
    static final class Reading {
        int count;
        double[] rgb,lab,hsv;
        double spread,clipped,dark,sharpness;
        String quality="";
        boolean valid(){return lab!=null;}
        void warn(String w){quality+=(quality.isEmpty()?"":" · ")+w;}
        int color(){return !valid()?0xffcbd6db:0xff000000 | ((int)round(rgb[0])<<16) | ((int)round(rgb[1])<<8) | (int)round(rgb[2]);}
    }
    static double rounded(double x,int precision){double k=pow(10,precision);return copySign(floor(abs(x)*k+.5)/k,x);}
    static double f(double t){return t>.008856?cbrt(t):7.787*t+16./116;}
    static double[] hsv(double[] rgb){
        double r=rgb[0],g=rgb[1],b=rgb[2],m=max(r,max(g,b)),d=m-min(r,min(g,b));
        double h=d==0?0:m==r?(g-b)/d:m==g?2+(b-r)/d:4+(r-g)/d;
        return new double[]{rounded((h*60+360)%360,3),rounded(m==0?0:100*d/m,3),rounded(100*m/255,3)};
    }
    static double hue(double a,double b){return a==0&&b==0?0:(toDegrees(atan2(b,a))+360)%360;}
    static double gain(double c){double c7=pow(c,7);return sqrt(c7/(c7+6103515625.));}
    // CIEDE2000, all weighting parameters set to one. Hue is cyclic.
    static double de00(double[] u,double[] v){
        double c=(hypot(u[1],u[2])+hypot(v[1],v[2]))/2;
        double scale=1+.5*(1-gain(c)), a=scale*u[1], b=scale*v[1];
        double c1=hypot(a,u[2]),c2=hypot(b,v[2]),h1=hue(a,u[2]),h2=hue(b,v[2]);
        double dh=h2-h1,h=(h1+h2)/2;
        if(c1*c2==0){dh=0;h=h1+h2;} else if(abs(dh)>180){dh+=dh>0?-360:360;h+=h<180?180:-180;}
        double l=(u[0]+v[0])/2-50, cm=(c1+c2)/2;
        double t=1-.17*cos(toRadians(h-30))+.24*cos(toRadians(2*h))+.32*cos(toRadians(3*h+6))-.20*cos(toRadians(4*h-63));
        double dl=(v[0]-u[0])/(1+.015*l*l/sqrt(20+l*l)), dc=(c2-c1)/(1+.045*cm);
        double dH=2*sqrt(c1*c2)*sin(toRadians(dh/2))/(1+.015*cm*t);
        double rot=-2*gain(cm)*sin(toRadians(60*exp(-pow((h-275)/25,2))));
        return rounded(sqrt(max(0,dl*dl+dc*dc+dH*dH+rot*dc*dH)),4);
    }
    static double median(double[] a,int count){Arrays.sort(a,0,count);return (a[(count-1)/2]+a[count/2])/2;}
    static double byteMedian(int[] histogram,int n){
        int low=-1,total=0;
        for(int i=0;i<256;i++){
            total+=histogram[i];
            if(low<0&&total>(n-1)/2)low=i;
            if(total>n/2)return (low+i)*.5;
        }
        throw new IllegalStateException();
    }
    static double gray(int argb){return ((argb>>16&255)+(argb>>8&255)+(argb&255))/3.;}
    static boolean included(int i,int j,int w,int h,boolean circle){
        if(i<0||j<0||i>=w||j>=h)return false;
        if(!circle)return true;
        long x=2L*i+1-w,y=2L*j+1-h;
        return x*x+y*y<=(long)w*w;
    }
    // Input is the exact cropped inner rectangle. Pixels outside a circle are ignored.
    static Reading evaluate(int[] px,int w,int h,boolean circle){
        if(w<1||h<1||w*(long)h>MAX_AREA||px.length!=w*h||circle&&w!=h)throw new IllegalArgumentException();
        Reading out=new Reading();int n=0, clipped=0,dark=0,light=0;
        double[] ls=new double[px.length],as=new double[px.length],bs=new double[px.length];
        int[][] histogram=new int[3][256];double lap=0,lap2=0;
        for(int j=0;j<h;j++){
            if(Thread.currentThread().isInterrupted())throw new java.util.concurrent.CancellationException();
            for(int i=0;i<w;i++){
                if(!included(i,j,w,h,circle))continue;
                int k=j*w+i,p=px[k];
                if(p>>>24!=255){out.warn("选区含透明像素，请重画");return out;}
                int r=p>>16&255,g=p>>8&255,b=p&255;
                histogram[0][r]++; histogram[1][g]++; histogram[2][b]++;
                if(max(r,max(g,b))>=254)clipped++;
                if(max(r,max(g,b))<=5)dark++;
                if(min(r,min(g,b))>=245)light++;
                double R=LINEAR[r],G=LINEAR[g],B=LINEAR[b];
                double X=f((.412453*R+.357580*G+.180423*B)/.95047), Y=f(.212671*R+.715160*G+.072169*B), Z=f((.019334*R+.119193*G+.950227*B)/1.08883);
                ls[n]=116*Y-16;as[n]=500*(X-Y);bs[n]=200*(Y-Z);n++;
                double q=gray(p), edge=-4*q;
                edge+=included(i-1,j,w,h,circle)?gray(px[k-1]):q;
                edge+=included(i+1,j,w,h,circle)?gray(px[k+1]):q;
                edge+=included(i,j-1,w,h,circle)?gray(px[k-w]):q;
                edge+=included(i,j+1,w,h,circle)?gray(px[k+w]):q;
                lap+=edge;lap2+=edge*edge;
            }
        }
        out.count=n;
        if(n<MIN_COUNT){out.warn("有效像素不足 400，请扩大选区");return out;}
        double[] temp=new double[n];
        out.rgb=new double[3];out.lab=new double[3];
        for(int ch=0;ch<3;ch++){
            out.rgb[ch]=byteMedian(histogram[ch],n);
            System.arraycopy(ch==0?ls:ch==1?as:bs,0,temp,0,n);out.lab[ch]=median(temp,n);
        }
        for(int i=0;i<n;i++){
            double d=ls[i]-out.lab[0], e=as[i]-out.lab[1], f=bs[i]-out.lab[2];temp[i]=sqrt(d*d+e*e+f*f);
        }
        for(int i=0;i<3;i++)out.lab[i]=rounded(out.lab[i],5);
        out.hsv=hsv(out.rgb); double spread=median(temp,n),sharp=max(0,lap2/n-pow(lap/n,2));
        out.sharpness=rounded(sharp,3);out.spread=rounded(spread,4);
        out.clipped=rounded(clipped/(double)n,5);out.dark=rounded(dark/(double)n,5);
        if(clipped>=n*.05)out.warn("通道饱和");
        if(dark>n*.1)out.warn("暗部较多");
        if(light>n*.1)out.warn("检查反光");
        if(min(w,h)<20)out.warn("区域较窄");
        if(spread>8)out.warn("区域颜色不均匀");
        if(sharp<2)out.warn("纹理较少，请核对焦点");
        return out;
    }
}
