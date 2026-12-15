package cn.colorlens.field;

import java.util.Arrays;

import java.io.File;

import org.junit.Test;
import static org.junit.Assert.*;
import static cn.colorlens.field.ColorEngine.*;

public class FieldTest {
    // Reference from the frozen desktop 2.4 G2 build, including per-pixel Lab medians.
    static final double[][] SAMPLE={
        {169,114,75,52.92713,17.34044,30.21297,24.894,55.621,66.275},
        {183,138,86,60.70935,10.87404,34.27158,32.165,53.005,71.765},
        {206,173,111,72.33456,3.85637,36.20166,39.158,46.117,80.784},
        {208,176,115,73.35082,3.48281,35.45277,39.355,44.712,81.569},
        {230,209,151,84.30843,-1.03813,31.44722,44.051,34.348,90.196}
    }, MATRIX={
        {0,9.2477,20.0211,20.7123,28.6422},
        {9.2477,0,10.9373,11.684,19.9815},
        {20.0211,10.9373,0,0.8485,9.4145},
        {20.7123,11.684,0.8485,0,8.5807},
        {28.6422,19.9815,9.4145,8.5807,0}
    };
    @Test public void matchesDesktop() throws Exception {
        Object tube=Class.forName("javax.imageio.ImageIO").getMethod("read",File.class).invoke(null,new File("src/main/assets/five.png"));
        Reading[] data=new Reading[5];
        for(int i=0;i<5;i++){
            int[] pixels=(int[])tube.getClass().getMethod("getRGB",int.class,int.class,int.class,int.class,int[].class,int.class,int.class).invoke(tube,197+i*247,428,56,144,null,0,56);
            Reading v=data[i]=evaluate(pixels,56,144,false);
            assertEquals(8064,v.count); assertEquals("",v.quality);
            assertArrayEquals(Arrays.copyOfRange(SAMPLE[i],0,3),v.rgb,1e-7);
            assertArrayEquals(Arrays.copyOfRange(SAMPLE[i],3,6),v.lab,1e-7);
            assertArrayEquals(Arrays.copyOfRange(SAMPLE[i],6,9),v.hsv,1e-7);
        }
        for(int i=0;i<5;i++)for(int j=0;j<5;j++)assertEquals(MATRIX[i][j],de00(data[i].lab,data[j].lab),1e-7);
    }
    @Test public void guardrails(){
        int[] p=new int[900];Arrays.fill(p,0xffffffff);
        assertTrue(evaluate(p,30,30,false).quality.contains("饱和"));
        assertFalse(evaluate(p,30,30,true).count==900);
        p[0]=0; assertFalse(evaluate(p,30,30,false).valid());
        assertTrue(evaluate(p,30,30,true).valid());
        int[] q=new int[399];Arrays.fill(q,0xff448899);assertFalse(evaluate(q,19,21,false).valid());
        assertFalse(new Region(1,"R1",10,10,12,15,false).fits(20,25));
    }
    @Test public void referenceAndAchromatic(){
        assertEquals(2.0425,de00(new double[]{50,2.6772,-79.7751},new double[]{50,0,-82.7485}),1e-7);
        assertEquals(0,de00(new double[3],new double[3]),0);
        assertArrayEquals(new double[]{0,0,100},hsv(new double[]{255,255,255}),1e-6);
    }
}

