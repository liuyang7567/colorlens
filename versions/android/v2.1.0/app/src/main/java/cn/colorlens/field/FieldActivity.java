package cn.colorlens.field;

import android.app.*;
import android.content.*;
import android.content.res.Configuration;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import android.text.*;
import android.view.*;
import android.widget.*;
import androidx.core.content.FileProvider;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import org.json.JSONObject;
import java.io.*;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;
import static cn.colorlens.field.ColorEngine.*;

public final class FieldActivity extends FieldUi implements PhotoCanvas.Listener {
    private static final int PICK=11, SHOOT=12, JSON=13, CSV=14;
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private final ArrayDeque<Study> undo=new ArrayDeque<>();
    private final PhotoCanvas.Viewport viewport=new PhotoCanvas.Viewport();
    private ExperimentStore store;
    private List<ExperimentStore.Entry> entries=Collections.emptyList();
    private Study study;
    private int tab,tool=1;
    private LinearLayout root,body;
    private ScrollView scroll;
    private View cover;
    private TextView progress;
    private File capture;
    private boolean busy,destroyed;
    private AlertDialog edit;
    private Runnable deferred;
    private String stamp(long ms,String pattern){return new SimpleDateFormat(pattern,Locale.ROOT).format(new Date(ms));}

    @Override protected void onCreate(Bundle state){
        super.onCreate(state);store=new ExperimentStore(this);
        WindowCompat.setDecorFitsSystemWindows(getWindow(),false);
        FrameLayout panel=new FrameLayout(this);panel.setBackgroundColor(WHITE);
        root=col();panel.addView(root,new FrameLayout.LayoutParams(FILL,FILL));
        ViewCompat.setOnApplyWindowInsetsListener(root,(v,i)->{
            androidx.core.graphics.Insets in=i.getInsets(WindowInsetsCompat.Type.systemBars()|WindowInsetsCompat.Type.displayCutout()|WindowInsetsCompat.Type.ime());
            v.setPadding(in.left,in.top,in.right,in.bottom);return i;
        });
        progress=text("",15,WHITE,true);progress.setGravity(Gravity.CENTER);progress.setBackgroundColor(0xc0103646);
        progress.setClickable(true);progress.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        panel.addView(progress,new FrameLayout.LayoutParams(FILL,FILL));cover=progress;cover.setVisibility(View.GONE);
        setContentView(panel);render(false);
        if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::goBack);
        if(state!=null){
            String photo=state.getString("photo"),meta=state.getString("meta"),shot=state.getString("camera");
            if(shot!=null)capture=store.cameraFile(shot);
            tool=state.getInt("tool",1);
            if(photo!=null&&meta!=null){
                work("恢复取样…",()->store.resume(photo,new JSONObject(meta)),s->{
                    s.dirty=state.getBoolean("dirty");study=s;navigate(state.getInt("tab"));
                },"临时图像不可用，可从记录重新打开");
            }else if(state.getInt("tab")==2)navigate(2);
        }else io.execute(store::prune);
    }
    @Override protected void onSaveInstanceState(Bundle b){
        super.onSaveInstanceState(b);b.putInt("tab",tab);b.putInt("tool",tool);
        if(capture!=null)b.putString("camera",capture.getName());
        if(study!=null)try{
            b.putString("meta",study.metadata().toString());b.putString("photo",study.original.getName());b.putBoolean("dirty",study.dirty);
        }catch(Exception ignored){}
    }
    @Override public void onConfigurationChanged(Configuration c){super.onConfigurationChanged(c);render(false);}
    @Override protected void onDestroy(){destroyed=true;if(edit!=null)edit.dismiss();io.shutdownNow();super.onDestroy();}
    @Override public void onBackPressed(){goBack();}
    private void goBack(){
        if(busy)return;
        if(tab!=0){navigate(0);return;}
        if(study==null)finish();else confirmReplace(()->replace(null));
    }
    @Override public void feedback(String message){Toast.makeText(this,message,Toast.LENGTH_SHORT).show();}
    private <T> void work(String msg,Callable<T> task,Consumer<T> done,String failure){
        if(busy)return;busy=true;progress.setText(msg);cover.setVisibility(View.VISIBLE);
        io.execute(()->{
            try{T result=task.call();runOnUiThread(()->complete(()->done.accept(result)));}
            catch(OutOfMemoryError error){runOnUiThread(()->complete(()->feedback("内存不足，请缩小选区或裁剪照片")));}
            catch(Exception e){
                String reason=e instanceof IllegalArgumentException&&e.getMessage()!=null&&e.getMessage().matches("[\\p{IsHan}].*")?e.getMessage():failure;
                runOnUiThread(()->complete(()->feedback(reason)));
            }
        });
    }
    private void complete(Runnable done){
        if(destroyed||isFinishing())return;
        busy=false;cover.setVisibility(View.GONE);done.run();
        if(!busy&&deferred!=null){Runnable r=deferred;deferred=null;r.run();}
    }
    private void replace(Study result){
        if(study!=null&&(result==null||!study.original.equals(result.original)))study.original.delete();
        study=result;undo.clear();viewport.reset();tool=study!=null&&!study.regions.isEmpty()?0:1;navigate(0);
    }
    private void confirmReplace(Runnable next){
        if(study==null||!study.dirty){next.run();return;}
        AlertDialog.Builder b=new AlertDialog.Builder(this).setTitle("保留本次取样？").setMessage("当前修改尚未存入记录。")
            .setNegativeButton("取消",null).setNeutralButton("放弃修改",(d,i)->next.run());
        if(!study.regions.isEmpty())b.setPositiveButton("保存并继续",(d,i)->save(next));b.show();
    }
    private void choose(){confirmReplace(()->new AlertDialog.Builder(this).setTitle("选择图像来源")
        .setItems(new String[]{"拍摄照片","从相册或文件导入","五管示例 · 教学模拟数据","返回起始页"},(d,i)->{
            if(i==3)replace(null);else acquire(i);
        }).show());}
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants){
        super.onRequestPermissionsResult(code,permissions,grants);
        if(code==707){if(grants.length>0&&grants[0]==0)acquire(0);else feedback("未授权拍照，仍可从相册导入");}
    }
    private void acquire(int i){
        try{
            if(i==2){load(null,null);return;}
            if(i==1){startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*"),PICK);return;}
            if(checkSelfPermission(android.Manifest.permission.CAMERA)!=0){requestPermissions(new String[]{android.Manifest.permission.CAMERA},707);return;}
            capture=store.cameraFile();Uri u=FileProvider.getUriForFile(this,getPackageName()+".camera",capture);
            Intent camera=new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT,u);
            camera.setClipData(ClipData.newRawUri("camera",u));camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION|Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(camera,SHOOT);
        }catch(Exception e){if(capture!=null){capture.delete();capture=null;} feedback("系统相机或文件选择器不可用，请尝试其他来源");}
    }
    private void load(Uri u,File shot){
        String title="现场测色 "+stamp(System.currentTimeMillis(),"MM-dd HH:mm");
        work("读取并核对原图…",()->store.importPhoto(u,shot,title),this::replace,"图像不可读或格式不支持，请换一张静态照片");
    }
    private void export(boolean csv){
        String file="ColorLens-"+(study.simulated?"SIMULATED-":"")+stamp(System.currentTimeMillis(),"yyyyMMdd-HHmmss")+(csv?".csv":".json");
        try{startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(csv?"text/csv":"application/json").putExtra(Intent.EXTRA_TITLE,file),csv?CSV:JSON);}
        catch(Exception e){feedback("无法打开系统保存窗口");}
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        Runnable handle=()->{
            if(request==SHOOT){
                File shot=capture;capture=null;
                if(shot!=null){if(result==RESULT_OK)load(null,shot);else shot.delete();}return;
            }
            if(result!=RESULT_OK||data==null||data.getData()==null)return;
            Uri uri=data.getData();if(!"content".equals(uri.getScheme())){feedback("请选择系统文件");return;}
            if(request==PICK){load(uri,null);return;}
            if((request==JSON||request==CSV)&&study!=null){
                Study snap=study.copy();work("导出结果…",()->{store.export(snap,uri,request==CSV);return true;},
                    ok->feedback("已导出 "+(request==CSV?"CSV":"JSON")),"未能导出，请确认可用空间和写入权限");
            }
        };
        if(busy)deferred=handle;else handle.run();
    }
    private void save(Runnable after){
        if(study==null||study.regions.isEmpty()){feedback("请先绘制选区");return;}
        Study snap=study.copy();work("保存原图和读数…",()->{store.save(snap);return snap;},s->{
            study=s;feedback("已存入本机记录");render(true);if(after!=null)after.run();
        },"保存未完成，请确认可用空间或重新加载原图");
    }
    private void commit(Study next){
        if(undo.size()>=32)undo.removeFirst();undo.addLast(study);study=next;study.dirty=true;render(true);
    }
    private void undo(){if(undo.isEmpty()){feedback("没有可撤销的修改");return;}study=undo.removeLast();render(true);}
    @Override public void select(int id){study.selected=id;render(true);}
    @Override public void create(int x,int y,int w,int h){
        Study next=study.copy();
        try{next.add(x,y,w,h,tool==2);}catch(IllegalArgumentException e){feedback(e.getMessage());return;}
        work("计算选区…",()->{next.measure();return next;},this::commit,"选区计算失败，请缩小选区再试");
    }
    private void name(boolean experiment){
        EditText input=new EditText(this);input.setSingleLine();input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(32)});
        input.setText(experiment?study.title:study.active().name);input.selectAll();
        edit=new AlertDialog.Builder(this).setTitle(experiment?"实验名称":"样本名称").setView(input).setNegativeButton("取消",null)
            .setPositiveButton("确定",(d,i)->{
                String title=input.getText().toString().replaceAll("[\\p{Cntrl}]"," ").trim();
                if(title.isEmpty()){feedback("名称不能为空");return;}
                Study next=study.copy();if(experiment)next.title=title;else next.rename(title);commit(next);
            }).show();
    }
    private void coordinates(){
        boolean circle=tool==2;String[] fields=circle?new String[]{"左上 X","左上 Y","直径"}:new String[]{"左上 X","左上 Y","宽度","高度"};
        LinearLayout grid=col();pad(grid,20,6);note(grid,"原图左上角为 (0, 0)，单位为像素。圆形按外接正方形定位。");
        EditText[] inputs=new EditText[fields.length];
        for(int i=0;i<fields.length;i++){
            LinearLayout row=line(grid);put(row,text(fields[i],14,INK,false),82,WRAP,0);
            EditText v=inputs[i]=put(row,new EditText(this),0,WRAP,1);v.setInputType(InputType.TYPE_CLASS_NUMBER);v.setHint(fields[i]);v.setFilters(new InputFilter[]{new InputFilter.LengthFilter(5)});
        }
        ScrollView box=new ScrollView(this);box.addView(grid);
        edit=new AlertDialog.Builder(this).setTitle(circle?"新建圆形选区":"新建矩形选区").setView(box).setNegativeButton("取消",null)
            .setPositiveButton("测量",(d,i)->{try{int[] a=new int[4];for(int j=0;j<inputs.length;j++)a[j]=Integer.parseInt(inputs[j].getText().toString());
                create(a[0],a[1],a[2],circle?a[2]:a[3]);}catch(NumberFormatException bad){feedback("请填写完整的像素坐标");}}).show();
    }
    private void navigate(int dest){
        if(dest==2)work("读取记录…",store::history,list->{entries=list;tab=2;render(false);},"无法读取本机记录");
        else {tab=dest;render(false);}
    }
    private void help(){
        new AlertDialog.Builder(this).setTitle("镜析 · 移动测色兼容模式").setMessage(
            "固定光源、背景、曝光和白平衡，尽量把对照与样本拍进同一张图。避免反光、管壁与气泡。\n\n选择矩形或圆形，沿对角线拖动。双指缩放，选移动后拖动画面。白色虚线标出内缩后的采样范围。首个有效选区自动作为对照。\n\n系统按原尺寸解码到 sRGB。逐通道取 RGB 中位数，HSV 由该 RGB 换算。Lab 由逐像素转换后取中位数。色差采用 CIEDE2000。透明区域或不足 400 像素不出读数。\n\n仅作同图相对比较，未经仪器标定，不推断浓度或临床结论。记录保存在本机，卸载会清除。导出不含照片。")
            .setPositiveButton("知道了",null).show();
    }
    private void render(boolean preserve){
        int old=preserve&&scroll!=null?scroll.getScrollY():0;
        root.removeAllViews();LinearLayout head=line(root);pad(head,14,5);
        ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.lens);put(head,logo,32,32,0);gap(head,9);
        oneLine(wide(head,"镜析  ColorLens",17,INK,true));
        if(study!=null&&tab!=2){put(head,button("换图",TEAL,WHITE,this::choose),50,WRAP,0);gap(head,3);
            TextView save=put(head,button(study.dirty?"保存":"已保存",TEAL,LIGHT,()->{if(study.dirty)save(null);else feedback("已保存，可在记录中打开");}),65,WRAP,0);save.setTextSize(13);}
        else put(head,button("使用说明",TEAL,WHITE,this::help),76,WRAP,0);
        boolean split=tab==0&&study!=null&&getResources().getConfiguration().screenWidthDp>=600&&getResources().getConfiguration().orientation==Configuration.ORIENTATION_LANDSCAPE;
        LinearLayout host=split?put(root,row(),FILL,0,1):root;
        host.setBackgroundColor(split?PAPER:WHITE);
        LinearLayout photoPane=split?put(host,col(),0,FILL,1.1f):null;
        if(split)pad(photoPane,10,6);
        scroll=put(host,new ScrollView(this),split?0:FILL,split?FILL:0,1);scroll.setBackgroundColor(PAPER);scroll.setVerticalScrollBarEnabled(false);scroll.setFillViewport(true);
        body=col();pad(body,14,14);scroll.addView(body);
        if(tab==2)history();else if(study==null)startPage();else{
            LinearLayout header=split?photoPane:body;LinearLayout h=line(header);oneLine(wide(h,study.title,split?16:19,INK,true));
            put(h,button("改名",TEAL,PAPER,()->name(true)),52,WRAP,0).setTextSize(13);
            LinearLayout info=line(header);pill(info,study.label(),study.simulated?AMBER:TEAL,study.simulated?0xffffeed6:LIGHT);gap(info,8);
            TextView size=wide(info,study.photo.getWidth()+" × "+study.photo.getHeight()+" px",12,MUTE,false);size.setGravity(Gravity.END);gap(header,split?4:10);
            if(tab==0)bench(photoPane);else results();
            gap(body,10);add(body,button("取样与计算说明",TEAL,PAPER,this::help));
        }
        LinearLayout nav=line(root);pad(nav,12,5);String[] titles={"取样","结果","记录"};
        for(int j=0;j<3;j++){
            int id=j;boolean on=j==tab;int color=on?TEAL:MUTE;
            LinearLayout item=put(nav,col(),0,WRAP,1);item.setGravity(Gravity.CENTER);pad(item,2,5);
            item.setBackground(round(on?LIGHT:WHITE,14));item.setOnClickListener(v->navigate(id));item.setSelected(on);item.setFocusable(true);
            put(item,new Marker(id,color),21,21,0);gap(item,2);put(item,text(titles[j],12,color,true),WRAP,WRAP,0);
            if(j<2)gap(nav,6);
        }
        if(old>0){ScrollView current=scroll;current.post(()->current.scrollTo(0,old));}
    }
    private void startPage(){
        if(tab==1){gap(body,16);label(body,"暂无测量结果",22,INK,true);gap(body,10);note(body,"先打开一张照片，绘制或输入选区。也可以在记录中打开已保存的实验。");gap(body,18);add(body,button("开始取样",WHITE,TEAL,()->navigate(0)));return;}
        gap(body,6);label(body,"现场测色",26,INK,true);gap(body,6);note(body,"在同一张照片里测量颜色，比较样本与对照。");gap(body,18);
        LinearLayout banner=add(body,col());banner.setBackground(round(NAVY,20));pad(banner,18,18);
        LinearLayout top=line(banner);wide(top,"新建实验",19,WHITE,true);pill(top,"本机离线",0xffb7f5eb,0xff23545e);gap(banner,10);
        label(banner,"将样本和对照一起入镜，保持光照均匀。",14,0xffc9e0e4,false);gap(banner,20);
        add(banner,button("拍摄照片",NAVY,0xff91e5d5,()->acquire(0)));gap(banner,9);
        add(banner,button("从相册或文件导入",WHITE,0xff285565,()->acquire(1)));gap(body,16);
        LinearLayout ex=sheet(body);LinearLayout t=line(ex);wide(t,"五管显色对照",17,INK,true);pill(t,"教学模拟数据",AMBER,0xffffeed6);gap(ex,10);
        ImageView preview=new ImageView(this);preview.setScaleType(ImageView.ScaleType.CENTER_CROP);preview.setContentDescription("五管模拟图预览");
        try(InputStream stream=getAssets().open("five.png")){BitmapFactory.Options opt=new BitmapFactory.Options();opt.inSampleSize=2;preview.setImageBitmap(BitmapFactory.decodeStream(stream,null,opt));}catch(IOException ignored){}
        put(ex,preview,FILL,149,0);gap(ex,9);add(ex,button("打开示例，体验取样",TEAL,LIGHT,()->acquire(2)));gap(body,14);
        note(body,"原图与记录保存在本机。仅作同图比较。");
    }
    private void bench(LinearLayout photoPane){
        int height=Math.min(345,Math.max(190,Math.round(getResources().getConfiguration().screenWidthDp*.61f)));
        PhotoCanvas canvas=put(photoPane==null?body:photoPane,new PhotoCanvas(this,study,viewport,tool,this),FILL,photoPane==null?height:0,photoPane==null?0:1);
        canvas.setBackground(round(0xff142c36,14));canvas.setClipToOutline(true);gap(body,8);
        LinearLayout tools=line(body);tools.setBackground(round(WHITE,12));pad(tools,3,3);
        String[] modes={"移动","矩形","圆形"};
        for(int i=0;i<3;i++){int id=i;action(tools,modes[i],tool==i,()->{tool=id;render(true);});}
        action(tools,"复位",false,()->{viewport.reset();canvas.invalidate();});gap(body,3);
        LinearLayout hints=line(body);wide(hints,tool==0?"双指缩放，单指移动":"沿对角线拖动取样",12,MUTE,false);
        put(hints,button("坐标",TEAL,PAPER,this::coordinates),50,WRAP,0);put(hints,button("撤销",undo.isEmpty()?MUTE:TEAL,PAPER,this::undo),50,WRAP,0);
        if(study.active()==null){LinearLayout l=sheet(body);label(l,"添加第一个选区",17,INK,true);gap(l,8);note(l,"选择矩形或圆形，在照片上拖动。首个有效选区会成为对照。请避开管壁、反光和气泡。");return;}
        LinearLayout chips=row();HorizontalScrollView strip=strip(body,chips);View current=null;
        for(Region r:study.regions){
            boolean on=r.id==study.selected;
            TextView chip=button("R"+r.id+(r.id==study.control?" 对照":!study.valid(r.id)?" !":""),on?WHITE:INK,on?NAVY:WHITE,()->select(r.id));
            put(chips,chip,r.id==study.control?81:57,WRAP,0);gap(chips,6);if(on)current=chip;
        }
        View focus=current;if(focus!=null)strip.post(()->strip.scrollTo(Math.max(0,focus.getLeft()-strip.getWidth()/2+focus.getWidth()/2),0));
        gap(body,9);LinearLayout box=sheet(body);Region r=study.active();Reading v=study.readings.get(r.id);
        LinearLayout head=line(box);swatch(head,v.color(),38);LinearLayout caption=put(head,col(),0,WRAP,1);
        oneLine(label(caption,"R"+r.id+"   "+r.name,16,INK,true));gap(caption,4);label(caption,v.count+" 有效像素",12,MUTE,false);
        LinearLayout delta=put(head,col(),WRAP,WRAP,0);delta.setGravity(Gravity.END);
        put(delta,text(study.control==0?"无对照":"ΔE₀₀  /  R"+study.control,11,MUTE,false),WRAP,WRAP,0);
        put(delta,text(study.distance(r.id,study.control),19,TEAL,true),WRAP,WRAP,0);
        divider(box);values(box,v);gap(box,6);
        if(!v.quality.isEmpty()){label(box,v.quality,13,AMBER,true);gap(box,6);}
        LinearLayout actions=line(box);
        action(actions,r.id==study.control?"当前对照":"设为对照",r.id!=study.control&&v.valid(),()->{
            if(!v.valid()){feedback("请选择有效选区");return;}
            if(study.control!=r.id){Study next=study.copy();next.control=r.id;commit(next);}
        });
        action(actions,"重命名",false,()->name(false));action(actions,"删除",false,()->{Study s=study.copy();s.remove();commit(s);}).setTextColor(DANGER);
        gap(body,10);add(body,button("查看色差矩阵与导出",WHITE,TEAL,()->navigate(1)));
    }
    private String rgb(double n){return n==(int)n?Integer.toString((int)n):Double.toString(n);}
    private void values(LinearLayout box,Reading v){
        if(!v.valid())return;
        metric(box,"RGB",rgb(v.rgb[0])+"   "+rgb(v.rgb[1])+"   "+rgb(v.rgb[2]));
        metric(box,"Lab",fmt("%.3f  %.3f  %.3f",v.lab[0],v.lab[1],v.lab[2]));
        metric(box,"HSV",fmt("%.1f°  %.1f%%  %.1f%%",v.hsv[0],v.hsv[1],v.hsv[2]));
    }
    private void cell(LinearLayout line,String title,int width,int fg,int bg){
        TextView v=put(line,text(title,12,fg,width==40||fg==TEAL),width,35,0);v.setGravity(Gravity.CENTER);v.setBackground(round(bg,6));gap(line,2);
    }
    private void results(){
        if(study.regions.isEmpty()){note(body,"请先绘制选区，再查看结果。");gap(body,10);add(body,button("返回取样",WHITE,TEAL,()->navigate(0)));return;}
        LinearLayout box=sheet(body);label(box,"色差最小的两个选区",13,MUTE,false);gap(box,5);label(box,study.nearest(),19,TEAL,true);gap(box,14);
        LinearLayout export=line(box);action(export,"导出 CSV",true,()->export(true));gap(export,8);action(export,"导出 JSON",true,()->export(false));gap(body,12);
        LinearLayout card=sheet(body);label(card,"两两色差   ΔE₀₀",17,INK,true);gap(card,6);note(card,"横滑查看全部列。浅绿色标出对照行和列。");gap(card,10);
        int cw=Math.max(54,Math.round(55*getResources().getConfiguration().fontScale));
        int width=getResources().getConfiguration().screenWidthDp-56;
        if(study.regions.size()<=5)cw=Math.max(cw,Math.min(75,(width-42)/study.regions.size()-2));
        LinearLayout frame=line(card),labels=put(frame,col(),40,WRAP,0);
        cell(line(labels),"区域",40,MUTE,WHITE);
        HorizontalScrollView swipe=put(frame,new HorizontalScrollView(this),0,WRAP,1);
        LinearLayout table=col();table.setMinimumWidth((dp(cw)+dp(2))*study.regions.size());swipe.addView(table);
        LinearLayout top=put(table,row(),WRAP,WRAP,0);
        for(Region r:study.regions)cell(top,"R"+r.id,cw,r.id==study.control?TEAL:INK,WHITE);
        for(Region a:study.regions){
            cell(line(labels),"R"+a.id,40,a.id==study.control?TEAL:INK,WHITE);gap(labels,2);
            LinearLayout row=put(table,row(),WRAP,WRAP,0);
            for(Region b:study.regions){boolean control=a.id==study.control||b.id==study.control;
                cell(row,study.distance(a.id,b.id),cw,control?TEAL:INK,control?LIGHT:a.id==b.id?PAPER:WHITE);}
            gap(table,2);
        }
        gap(body,16);label(body,"选区明细  /  "+study.regions.size(),18,INK,true);gap(body,3);
        for(Region r:study.regions){
            gap(body,10);LinearLayout l=sheet(body);Reading v=study.readings.get(r.id);LinearLayout h=line(l);
            swatch(h,v.color(),32);wide(h,"R"+r.id+"   "+r.name,16,INK,true);put(h,button("定位",TEAL,LIGHT,()->{study.selected=r.id;viewport.reset();navigate(0);}),58,WRAP,0);
            gap(l,8);note(l,fmt("%s   (%d, %d)   %d × %d px   ·   %d 像素",r.circle?"圆形":"矩形",r.x,r.y,r.w,r.h,v.count));
            values(l,v);if(v.valid()){
                metric(l,"ΔE₀₀",study.distance(r.id,study.control)+"   / R"+study.control);
                note(l,fmt("离散度 %.2f   饱和 %.1f%%   暗部 %.1f%%",v.spread,v.clipped*100,v.dark*100));
            }
            gap(l,7);label(l,v.quality.isEmpty()?"未触发质量提示":v.quality,13,v.quality.isEmpty()?TEAL:AMBER,true);
        }
        gap(body,12);note(body,"sRGB · D65/2° · 每边内缩 10%\n仅比较同一照片内的颜色。导出不含原图。");
    }
    private void history(){
        gap(body,7);label(body,"实验记录",24,INK,true);gap(body,8);note(body,"每次保存都生成一份独立记录。打开时核对原图并重新计算。卸载将清除本机记录。");gap(body,6);
        if(entries.isEmpty()){
            gap(body,20);LinearLayout empty=sheet(body);label(empty,"尚无本机记录",17,INK,true);gap(empty,8);note(empty,"完成取样后，点击右上角的保存。");gap(empty,12);add(empty,button("前往取样",WHITE,TEAL,()->navigate(0)));return;
        }
        for(ExperimentStore.Entry entry:entries){
            gap(body,12);LinearLayout l=sheet(body);label(l,entry.title,17,INK,true);gap(l,6);
            note(l,stamp(entry.time,"yyyy-MM-dd  HH:mm:ss")+(entry.count<0?"":"   ·   "+entry.count+" 个选区"));gap(l,6);
            label(l,entry.source,13,entry.source.contains("SIMULATED")?AMBER:MUTE,false);gap(l,9);
            LinearLayout actions=line(l);
            if(entry.count>=0)action(actions,"打开记录",true,()->confirmReplace(()->work("复核原图和选区…",()->store.open(entry),this::replace,"无法核对原图或记录已损坏")));
            action(actions,"删除记录",false,()->new AlertDialog.Builder(this).setTitle("删除这份记录？").setMessage(entry.title+"\n本机存档及其中的原图将被移除，无法撤销。")
                .setNegativeButton("取消",null).setPositiveButton("确认删除",(d,i)->work("删除中…",()->{if(!entry.file.delete())throw new IOException();return store.history();},
                list->{entries=list;if(study!=null&&study.saved==entry.time)study.dirty=true;for(Study past:undo)if(past.saved==entry.time)past.dirty=true;render(false);},"删除失败")).show()).setTextColor(DANGER);
        }
    }
}






