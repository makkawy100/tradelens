package com.youssef.openbar;
import android.content.Context;
import android.graphics.*;
import android.view.*;
import java.text.SimpleDateFormat;
import java.util.*;

public class ChartView extends View {
    public interface Listener {
        void onCrosshair(Candle c); void onMenu();
        void onSelect(); void onDrawingsChanged();
    }
    public Listener listener;
    public enum Type { CANDLES, LINE, AREA, BARS, HEIKIN, HOLLOW, BASELINE }
    public Type type=Type.CANDLES;
    public boolean showSMA=true, showEMA=false, showBB=false,
                   showRSI=false, showMACD=false, showVol=true,
                   showVWAP=false, showStoch=false, showATR=false, showIchi=false;
    public YahooClient.TF tf=YahooClient.TF.D1;
    public String symbolLabel="";
    public int scaleMode=0; // 0 linear, 1 log, 2 percent
    public enum DrawMode { NONE, TREND, HLINE, FIB, RECT, TEXT, MEASURE }
    public DrawMode drawMode=DrawMode.NONE;
    // drawings in data coords: two-point {idx1,price1,idx2,price2}
    public List<double[]> trends=new ArrayList<double[]>();
    public List<double[]> fibs=new ArrayList<double[]>();
    public List<double[]> rects=new ArrayList<double[]>();
    public List<Double> hlines=new ArrayList<Double>();
    public List<double[]> texts=new ArrayList<double[]>();
    public List<String> textLabels=new ArrayList<String>();
    public String pendingText="";
    public boolean magnet=false, drawingsHidden=false, drawingsLocked=false;
    public boolean showAlerts=true;
    public List<Double> alertLines=new ArrayList<Double>();
    double[] pendingPt=null, measure=null;

    public static int BG=0xFF131722, GRID=0xFF2A2E39, AXIS=0xFF787B86;
    static final int UP=0xFF089981, DOWN=0xFFF23645;
    List<Candle> data=new ArrayList<Candle>();
    List<Candle> haData=new ArrayList<Candle>();
    List<Candle> compareData=null; public String compareLabel="";
    double[] sma20,sma50,sma200,ema9,ema21,rsi,bbU,bbM,bbL,macd,sig,hist;
    double[] vwap,stochK,stochD,atr,ichiTen,ichiKij,ichiA,ichiB,ichiChi;
    int visible=90; float offset=0;
    int crossIdx=-1; boolean crosshair=false;
    public int replayIdx=-1;
    Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
    float density;
    float gPriceH; double gHiT,gLoT,gBase=1; int gStart;

    public ChartView(Context c){ super(c);
        density=c.getResources().getDisplayMetrics().density; setBackgroundColor(BG); }
    float dp(float v){ return v*density; }

    public void setData(List<Candle> d){
        data=d; offset=0; crossIdx=-1; crosshair=false; pendingPt=null;
        measure=null; replayIdx=-1;
        double[] cl=Indicators.closes(d);
        sma20=Indicators.sma(cl,20); sma50=Indicators.sma(cl,50); sma200=Indicators.sma(cl,200);
        ema9=Indicators.ema(cl,9); ema21=Indicators.ema(cl,21);
        rsi=Indicators.rsiSeries(cl,14);
        double[][] bb=Indicators.bollinger(cl,20,2); bbU=bb[0]; bbM=bb[1]; bbL=bb[2];
        double[][] m=Indicators.macd(cl); macd=m[0]; sig=m[1]; hist=m[2];
        vwap=Indicators.vwap(d,tf.intraday());
        double[][] st=Indicators.stochastic(d,14,3,3); stochK=st[0]; stochD=st[1];
        atr=Indicators.atr(d,14);
        double[][] ic=Indicators.ichimoku(d);
        ichiTen=ic[0]; ichiKij=ic[1]; ichiA=ic[2]; ichiB=ic[3]; ichiChi=ic[4];
        haData=new ArrayList<Candle>();
        double prevO=0,prevC=0;
        for(int i=0;i<d.size();i++){ Candle c=d.get(i);
            double hc=(c.open+c.high+c.low+c.close)/4;
            double ho=i==0?(c.open+c.close)/2:(prevO+prevC)/2;
            haData.add(new Candle(c.timeSec,ho,Math.max(c.high,Math.max(ho,hc)),
                Math.min(c.low,Math.min(ho,hc)),hc,c.volume));
            prevO=ho; prevC=hc; }
        invalidate();
    }
    public int dataSize(){ return data.size(); }
    public Candle barAt(int i){ return i>=0&&i<data.size()?data.get(i):null; }
    public void resetView(){ offset=0; visible=90; crosshair=false; invalidate(); }
    public void setVisibleCount(int n){
        visible=Math.max(10,Math.min(600,n)); offset=0; clamp(); invalidate(); }
    public void clearDrawings(){
        trends.clear(); fibs.clear(); rects.clear(); hlines.clear();
        texts.clear(); textLabels.clear(); pendingPt=null; measure=null;
        invalidate(); notifyDrawings(); }
    void notifyDrawings(){ if(listener!=null)listener.onDrawingsChanged(); }

    // ---- drawings persistence: type|coords lines ----
    public String serializeDrawings(){
        StringBuilder sb=new StringBuilder();
        for(double[] t:trends)sb.append("T|").append(t[0]).append('|').append(t[1])
            .append('|').append(t[2]).append('|').append(t[3]).append('\n');
        for(double[] t:fibs)sb.append("F|").append(t[0]).append('|').append(t[1])
            .append('|').append(t[2]).append('|').append(t[3]).append('\n');
        for(double[] t:rects)sb.append("R|").append(t[0]).append('|').append(t[1])
            .append('|').append(t[2]).append('|').append(t[3]).append('\n');
        for(Double h:hlines)sb.append("H|").append(h).append('\n');
        for(int i=0;i<texts.size();i++)sb.append("X|").append(texts.get(i)[0])
            .append('|').append(texts.get(i)[1]).append('|')
            .append(textLabels.get(i).replace("\n"," ")).append('\n');
        return sb.toString();
    }
    public void restoreDrawings(String raw){
        trends.clear(); fibs.clear(); rects.clear(); hlines.clear();
        texts.clear(); textLabels.clear();
        if(raw!=null&&raw.length()>0)for(String line:raw.split("\n")){
            String[] f=line.split("\\|",-1);
            try{
                if(f[0].equals("T")&&f.length>=5)trends.add(new double[]{
                    d(f[1]),d(f[2]),d(f[3]),d(f[4])});
                else if(f[0].equals("F")&&f.length>=5)fibs.add(new double[]{
                    d(f[1]),d(f[2]),d(f[3]),d(f[4])});
                else if(f[0].equals("R")&&f.length>=5)rects.add(new double[]{
                    d(f[1]),d(f[2]),d(f[3]),d(f[4])});
                else if(f[0].equals("H")&&f.length>=2)hlines.add(d(f[1]));
                else if(f[0].equals("X")&&f.length>=4){
                    texts.add(new double[]{d(f[1]),d(f[2])}); textLabels.add(f[3]); }
            }catch(Exception ignored){}
        }
        invalidate();
    }
    static double d(String s){ return Double.parseDouble(s); }

    // ---- compare overlay ----
    public void setCompare(List<Candle> d,String label){
        compareData=d; compareLabel=label; invalidate(); }
    public void clearCompare(){ compareData=null; compareLabel=""; invalidate(); }

    // ---- replay ----
    public boolean replayOn(){ return replayIdx>=0; }
    public void setReplay(int idx){
        if(data.isEmpty())return;
        replayIdx=Math.max(0,Math.min(data.size()-1,idx));
        offset=0; crosshair=false; clamp(); invalidate(); }
    public void exitReplay(){ replayIdx=-1; offset=0; invalidate(); }
    int limit(){ return replayIdx>=0?Math.min(data.size(),replayIdx+1):data.size(); }

    ScaleGestureDetector scale=new ScaleGestureDetector(getContext(),
        new ScaleGestureDetector.SimpleOnScaleGestureListener(){
            public boolean onScale(ScaleGestureDetector d){
                visible=(int)Math.max(10,Math.min(600,visible/d.getScaleFactor()));
                clamp(); invalidate(); return true; }});
    GestureDetector gestures=new GestureDetector(getContext(),
        new GestureDetector.SimpleOnGestureListener(){
            public boolean onDoubleTap(MotionEvent e){ resetView(); return true; }});
    float downX,downY,lastX; long downT; boolean moved;
    Runnable longPress=new Runnable(){ public void run(){
        if(!moved&&drawMode==DrawMode.NONE){ crosshair=true; setCross(downX); invalidate(); } } };
    Runnable menuPress=new Runnable(){ public void run(){
        if(!moved&&drawMode==DrawMode.NONE&&listener!=null)listener.onMenu(); } };

    public boolean onTouchEvent(MotionEvent e){
        scale.onTouchEvent(e); gestures.onTouchEvent(e);
        if(e.getPointerCount()>1){ crosshair=false; return true; }
        switch(e.getActionMasked()){
            case MotionEvent.ACTION_DOWN:
                if(listener!=null)listener.onSelect();
                downX=lastX=e.getX(); downY=e.getY(); downT=System.currentTimeMillis(); moved=false;
                postDelayed(longPress,260); postDelayed(menuPress,650); return true;
            case MotionEvent.ACTION_MOVE:
                float dx=e.getX()-lastX; lastX=e.getX();
                if(Math.abs(e.getX()-downX)>dp(10)||Math.abs(e.getY()-downY)>dp(10))moved=true;
                if(crosshair&&drawMode==DrawMode.NONE) setCross(e.getX());
                else if(moved&&drawMode==DrawMode.NONE){ removeCallbacks(longPress); removeCallbacks(menuPress);
                    offset+=dx/(chartW()/visible); clamp(); invalidate(); }
                return true;
            case MotionEvent.ACTION_UP: case MotionEvent.ACTION_CANCEL:
                removeCallbacks(longPress); removeCallbacks(menuPress);
                if(!moved&&System.currentTimeMillis()-downT<300){
                    double[] pt={idxAt(e.getX()),priceAt(e.getY())};
                    if(drawingsLocked&&drawMode!=DrawMode.NONE){ invalidate(); return true; }
                    if(magnet&&drawMode!=DrawMode.NONE&&!data.isEmpty()){
                        Candle bc=data.get((int)pt[0]);
                        double[] cand={bc.open,bc.high,bc.low,bc.close};
                        double best=cand[0];
                        for(double v:cand)if(Math.abs(v-pt[1])<Math.abs(best-pt[1]))best=v;
                        pt[1]=best;
                    }
                    if(drawMode==DrawMode.HLINE){ hlines.add(pt[1]); notifyDrawings(); }
                    else if(drawMode==DrawMode.TEXT){
                        texts.add(pt);
                        textLabels.add(pendingText.length()>0?pendingText:"Text");
                        notifyDrawings(); }
                    else if(drawMode==DrawMode.TREND||drawMode==DrawMode.FIB
                            ||drawMode==DrawMode.RECT||drawMode==DrawMode.MEASURE){
                        if(pendingPt==null) pendingPt=pt;
                        else { double[] obj={pendingPt[0],pendingPt[1],pt[0],pt[1]};
                            if(drawMode==DrawMode.TREND){ trends.add(obj); notifyDrawings(); }
                            else if(drawMode==DrawMode.FIB){ fibs.add(obj); notifyDrawings(); }
                            else if(drawMode==DrawMode.RECT){ rects.add(obj); notifyDrawings(); }
                            else measure=obj;
                            pendingPt=null; }
                    } else { setCross(e.getX()); crosshair=true; }
                    invalidate();
                }
                return true;
        }
        return true;
    }
    void clamp(){ offset=Math.max(0,Math.min(Math.max(0,limit()-visible),offset)); }
    float axisW(){ return dp(58); }
    float chartW(){ return getWidth()-axisW(); }
    int startIdx(){ return Math.max(0,(int)(limit()-visible-offset)); }
    int endIdx(){ return Math.min(limit(),startIdx()+visible); }
    int idxAt(float x){ float cw=chartW()/visible;
        return Math.max(0,Math.min(Math.max(0,limit()-1),startIdx()+(int)(x/cw))); }
    double trans(double v){
        if(scaleMode==1&&v>0)return Math.log10(v);
        if(scaleMode==2&&gBase!=0)return (v/gBase-1)*100;
        return v; }
    double invTrans(double t){
        if(scaleMode==1)return Math.pow(10,t);
        if(scaleMode==2)return gBase*(1+t/100);
        return t; }
    double priceAt(float y){ if(gPriceH<=0)return 0;
        return invTrans(gLoT+(gPriceH-y)/gPriceH*(gHiT-gLoT)); }
    void setCross(float x){ if(data.isEmpty())return;
        crossIdx=idxAt(x);
        if(listener!=null)listener.onCrosshair(data.get(crossIdx));
        invalidate(); }
    String fmt(double v){ return Math.abs(v)>=1000?String.format(Locale.US,"%,.0f",v):
        Math.abs(v)>=10?String.format(Locale.US,"%.2f",v):String.format(Locale.US,"%.3f",v); }

    protected void onDraw(Canvas cv){
        super.onDraw(cv);
        if(data.isEmpty()){ p.setColor(AXIS); p.setTextSize(dp(14));
            p.setTextAlign(Paint.Align.CENTER);
            cv.drawText("Loading…",getWidth()/2f,getHeight()/2f,p);
            p.setTextAlign(Paint.Align.LEFT); return; }
        int s=startIdx(), e=endIdx(); gStart=s;
        List<Candle> disp=type==Type.HEIKIN?haData:data;
        float W=chartW(), H=getHeight();
        int panes=(showRSI?1:0)+(showMACD?1:0)+(showStoch?1:0)+(showATR?1:0);
        float paneH=panes==0?0:H*(panes<=2?0.16f:0.115f);
        float volH=showVol?H*0.11f:0;
        float priceH=H-paneH*panes-volH-dp(18); gPriceH=priceH;
        double hi=-1e18,lo=1e18,vmax=0;
        for(int i=s;i<e;i++){ Candle c=disp.get(i);
            hi=Math.max(hi,c.high); lo=Math.min(lo,c.low);
            vmax=Math.max(vmax,data.get(i).volume); }
        if(showBB)for(int i=s;i<e;i++){ if(!Double.isNaN(bbU[i]))hi=Math.max(hi,bbU[i]);
            if(!Double.isNaN(bbL[i]))lo=Math.min(lo,bbL[i]); }
        if(showIchi)for(int i=s;i<e;i++){
            if(!Double.isNaN(ichiA[i]))hi=Math.max(hi,ichiA[i]);
            if(!Double.isNaN(ichiB[i]))hi=Math.max(hi,ichiB[i]);
            if(!Double.isNaN(ichiA[i]))lo=Math.min(lo,ichiA[i]);
            if(!Double.isNaN(ichiB[i]))lo=Math.min(lo,ichiB[i]); }
        if(hi==lo){hi+=1;lo-=1;}
        gBase=data.get(s).close;
        double hiT=trans(hi), loT=trans(lo);
        double pad=(hiT-loT)*0.08; hiT+=pad; loT-=pad;
        gHiT=hiT; gLoT=loT;
        float cw=W/visible, bw=Math.max(1f,cw*0.65f);
        p.setTextSize(dp(10)); p.setTextAlign(Paint.Align.LEFT);
        for(int g=0;g<=5;g++){ double valT=loT+(hiT-loT)*g/5.0;
            float y=(float)(priceH-(valT-loT)/(hiT-loT)*priceH);
            p.setColor(GRID); p.setStrokeWidth(1); p.setStyle(Paint.Style.FILL);
            cv.drawLine(0,y,W,y,p);
            p.setColor(AXIS);
            String lab=scaleMode==2?String.format(Locale.US,"%+.1f%%",valT)
                                   :fmt(invTrans(valT));
            cv.drawText(lab,W+dp(4),y+dp(3),p); }
        int step=Math.max(1,visible/5);
        for(int i=s;i<e;i+=step){ float x=xOf(i,s,cw);
            p.setColor(GRID); cv.drawLine(x,0,x,priceH,p); }
        // ichimoku cloud (behind price)
        if(showIchi){
            for(int i=s;i<e-1;i++){
                if(Double.isNaN(ichiA[i])||Double.isNaN(ichiB[i])
                        ||Double.isNaN(ichiA[i+1])||Double.isNaN(ichiB[i+1]))continue;
                Path cloud=new Path();
                cloud.moveTo(xOf(i,s,cw),yOf(ichiA[i],priceH));
                cloud.lineTo(xOf(i+1,s,cw),yOf(ichiA[i+1],priceH));
                cloud.lineTo(xOf(i+1,s,cw),yOf(ichiB[i+1],priceH));
                cloud.lineTo(xOf(i,s,cw),yOf(ichiB[i],priceH));
                cloud.close();
                p.setColor(ichiA[i]>=ichiB[i]?0x33089981:0x33F23645);
                p.setStyle(Paint.Style.FILL); cv.drawPath(cloud,p);
            }
        }
        // volume
        if(showVol&&vmax>0)for(int i=s;i<e;i++){ Candle c=data.get(i);
            float x=xOf(i,s,cw), h=(float)(c.volume/vmax*volH);
            p.setColor(c.close>=c.open?0x66089981:0x66F23645);
            p.setStyle(Paint.Style.FILL);
            cv.drawRect(x-bw/2,priceH+volH-h,x+bw/2,priceH+volH,p); }
        // price series
        if(type==Type.CANDLES||type==Type.BARS||type==Type.HEIKIN||type==Type.HOLLOW){
            for(int i=s;i<e;i++){ Candle c=disp.get(i); float x=xOf(i,s,cw);
                boolean upBar;
                if(type==Type.HOLLOW&&i>0)upBar=data.get(i).close>=data.get(i-1).close;
                else upBar=c.close>=c.open;
                int col=upBar?UP:DOWN; p.setColor(col);
                p.setStyle(Paint.Style.FILL);
                p.setStrokeWidth(Math.max(1f,dp(1)));
                cv.drawLine(x,yOf(c.high,priceH),x,yOf(c.low,priceH),p);
                if(type==Type.BARS){
                    cv.drawLine(x-bw/2,yOf(c.open,priceH),x,yOf(c.open,priceH),p);
                    cv.drawLine(x,yOf(c.close,priceH),x+bw/2,yOf(c.close,priceH),p);
                } else {
                    float yO=yOf(c.open,priceH), yC=yOf(c.close,priceH);
                    float top=Math.min(yO,yC), bot=Math.max(top+1,Math.max(yO,yC));
                    if(type==Type.HOLLOW&&c.close>c.open){
                        p.setColor(BG); cv.drawRect(x-bw/2,top,x+bw/2,bot,p);
                        p.setColor(col); p.setStyle(Paint.Style.STROKE);
                        p.setStrokeWidth(Math.max(1f,dp(1.1f)));
                        cv.drawRect(x-bw/2,top,x+bw/2,bot,p);
                        p.setStyle(Paint.Style.FILL);
                    } else cv.drawRect(x-bw/2,top,x+bw/2,bot,p);
                } }
        } else if(type==Type.BASELINE){
            double base=data.get(s).close; float yBase=yOf(base,priceH);
            for(int i=s;i<e-1;i++){
                float x1=xOf(i,s,cw),x2=xOf(i+1,s,cw);
                float y1=yOf(data.get(i).close,priceH),y2=yOf(data.get(i+1).close,priceH);
                boolean above=(data.get(i).close+data.get(i+1).close)/2>=base;
                Path seg=new Path(); seg.moveTo(x1,y1); seg.lineTo(x2,y2);
                seg.lineTo(x2,yBase); seg.lineTo(x1,yBase); seg.close();
                p.setColor(above?0x33089981:0x33F23645); p.setStyle(Paint.Style.FILL);
                cv.drawPath(seg,p);
                p.setColor(above?UP:DOWN); p.setStyle(Paint.Style.STROKE);
                p.setStrokeWidth(dp(1.6f)); cv.drawLine(x1,y1,x2,y2,p);
            }
            p.setStyle(Paint.Style.FILL); p.setColor(AXIS); p.setStrokeWidth(1);
            p.setPathEffect(new DashPathEffect(new float[]{dp(4),dp(4)},0));
            cv.drawLine(0,yBase,W,yBase,p); p.setPathEffect(null);
            p.setTextSize(dp(9)); cv.drawText(fmt(base),dp(4),yBase-dp(3),p);
        } else {
            Path path=new Path(); boolean st=false;
            for(int i=s;i<e;i++){ float x=xOf(i,s,cw), y=yOf(data.get(i).close,priceH);
                if(!st){path.moveTo(x,y);st=true;} else path.lineTo(x,y); }
            if(type==Type.AREA){
                Path fill=new Path(path);
                fill.lineTo(xOf(e-1,s,cw),priceH); fill.lineTo(xOf(s,s,cw),priceH); fill.close();
                p.setColor(0x332962FF); p.setStyle(Paint.Style.FILL); cv.drawPath(fill,p);
            }
            p.setColor(0xFF2962FF); p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(dp(1.6f));
            cv.drawPath(path,p); p.setStyle(Paint.Style.FILL);
        }
        if(showSMA){ drawLine(cv,s,e,cw,priceH,sma20,0xFFF7A600);
                     drawLine(cv,s,e,cw,priceH,sma50,0xFF2962FF);
                     drawLine(cv,s,e,cw,priceH,sma200,0xFFE040FB); }
        if(showEMA){ drawLine(cv,s,e,cw,priceH,ema9,0xFF00BCD4);
                     drawLine(cv,s,e,cw,priceH,ema21,0xFFFF7043); }
        if(showBB){ drawLine(cv,s,e,cw,priceH,bbU,0xFF26A69A);
                    drawLine(cv,s,e,cw,priceH,bbM,0xFF787B86);
                    drawLine(cv,s,e,cw,priceH,bbL,0xFF26A69A); }
        if(showVWAP)drawLine(cv,s,e,cw,priceH,vwap,0xFFAB47BC);
        if(showIchi){ drawLine(cv,s,e,cw,priceH,ichiTen,0xFF2962FF);
                      drawLine(cv,s,e,cw,priceH,ichiKij,0xFFF23645);
                      drawLine(cv,s,e,cw,priceH,ichiA,0xFF089981);
                      drawLine(cv,s,e,cw,priceH,ichiB,0xFFF23645);
                      if(!replayOn())drawLine(cv,s,e,cw,priceH,ichiChi,0xFFB39DDB); }
        drawCompare(cv,s,e,cw,W,priceH);
        drawDrawings(cv,s,e,cw,W,priceH);
        // alert lines
        if(showAlerts)for(Double al:alertLines){ float y=yOf(al,priceH);
            if(y<0||y>priceH)continue;
            p.setColor(0xFFF7A600); p.setStrokeWidth(dp(1.2f));
            p.setPathEffect(new DashPathEffect(new float[]{dp(6),dp(4)},0));
            cv.drawLine(0,y,W,y,p); p.setPathEffect(null);
            p.setStyle(Paint.Style.FILL); p.setTextSize(dp(10));
            String lab="🔔 "+fmt(al);
            float tw=p.measureText(lab)+dp(10);
            cv.drawRect(W-tw,y-dp(10),W,y,p);
            p.setColor(Color.BLACK); cv.drawText(lab,W-tw+dp(5),y-dp(2.5f),p);
        }
        // last price (replay: bar at cutoff)
        Candle last=data.get(limit()-1);
        float yLast=yOf(last.close,priceH);
        if(yLast>=0&&yLast<=priceH){
            p.setColor(last.close>=last.open?UP:DOWN); p.setStrokeWidth(1);
            p.setStyle(Paint.Style.FILL);
            p.setPathEffect(new DashPathEffect(new float[]{dp(4),dp(4)},0));
            cv.drawLine(0,yLast,W,yLast,p); p.setPathEffect(null);
            cv.drawRect(W,yLast-dp(9),getWidth(),yLast+dp(9),p);
            p.setColor(Color.WHITE); p.setTextSize(dp(10));
            cv.drawText(fmt(last.close),W+dp(4),yLast+dp(3.5f),p);
            String cd=barCountdown();
            if(cd.length()>0){
                float cy=yLast+dp(9);
                p.setColor(0xFF363A45);
                cv.drawRect(W,cy,getWidth(),cy+dp(14),p);
                p.setColor(Color.WHITE); p.setTextSize(dp(9));
                cv.drawText(cd,W+dp(4),cy+dp(10.5f),p);
            }
        }
        float paneTop=priceH+volH;
        if(showRSI){ drawPane(cv,s,e,cw,W,paneTop,paneH,rsi,0,100,0xFFB39DDB,"RSI 14",
                new double[]{30,70}); paneTop+=paneH; }
        if(showStoch){
            drawPane(cv,s,e,cw,W,paneTop,paneH,stochK,0,100,0xFF2962FF,"Stoch 14,3,3",
                new double[]{20,80});
            drawPaneLine(cv,s,e,cw,paneTop,paneH,stochD,0,100,0xFFF7A600);
            paneTop+=paneH; }
        if(showATR){
            double mx=0; for(int i=s;i<e;i++)if(!Double.isNaN(atr[i]))mx=Math.max(mx,atr[i]);
            if(mx==0)mx=1;
            drawPane(cv,s,e,cw,W,paneTop,paneH,atr,0,mx*1.15,0xFF26A69A,"ATR 14",
                new double[]{});
            p.setColor(AXIS); p.setTextSize(dp(9));
            double cur=atr[e-1];
            if(!Double.isNaN(cur))cv.drawText(fmt(cur),dp(52),paneTop+dp(12),p);
            paneTop+=paneH; }
        if(showMACD){
            double mx=0; for(int i=s;i<e;i++) if(!Double.isNaN(hist[i]))
                mx=Math.max(mx,Math.max(Math.abs(hist[i]),
                    Math.max(Math.abs(macd[i]),Math.abs(sig[i]))));
            if(mx==0)mx=1;
            p.setColor(GRID); p.setStyle(Paint.Style.FILL);
            cv.drawLine(0,paneTop,W,paneTop,p);
            float midY=paneTop+paneH/2;
            cv.drawLine(0,midY,W,midY,p);
            for(int i=s;i<e;i++){ if(Double.isNaN(hist[i]))continue;
                float x=xOf(i,s,cw);
                float y=(float)(midY-hist[i]/mx*(paneH/2));
                p.setColor(hist[i]>=0?0x99089981:0x99F23645);
                cv.drawRect(x-bw/2,Math.min(midY,y),x+bw/2,Math.max(midY,y),p); }
            drawPaneLine(cv,s,e,cw,paneTop,paneH,macd,-mx,mx,0xFF2962FF);
            drawPaneLine(cv,s,e,cw,paneTop,paneH,sig,-mx,mx,0xFFF7A600);
            p.setColor(AXIS); p.setTextSize(dp(9)); cv.drawText("MACD",dp(6),paneTop+dp(12),p);
            paneTop+=paneH;
        }
        // time axis
        p.setColor(AXIS); p.setTextSize(dp(9)); p.setTextAlign(Paint.Align.CENTER);
        p.setStyle(Paint.Style.FILL);
        SimpleDateFormat sdf=new SimpleDateFormat(
            tf==YahooClient.TF.M1||tf==YahooClient.TF.M5?"HH:mm":
            tf.intraday()?"dd MMM HH:mm":
            tf==YahooClient.TF.W1||tf==YahooClient.TF.MO1?"MMM yy":"dd MMM yy",Locale.US);
        for(int i=s;i<e;i+=step) cv.drawText(
            sdf.format(new Date(data.get(i).timeSec*1000L)),xOf(i,s,cw),H-dp(5),p);
        p.setTextAlign(Paint.Align.LEFT);
        // crosshair
        if(crosshair&&crossIdx>=s&&crossIdx<e){
            Candle c=data.get(crossIdx); float x=xOf(crossIdx,s,cw);
            float y=yOf(c.close,priceH);
            p.setColor(0xFF9598A1); p.setStrokeWidth(1);
            p.setPathEffect(new DashPathEffect(new float[]{dp(4),dp(4)},0));
            cv.drawLine(x,0,x,paneTop,p); cv.drawLine(0,y,W,y,p);
            p.setPathEffect(null);
            p.setColor(0xFF363A45); cv.drawRect(W,y-dp(9),getWidth(),y+dp(9),p);
            p.setColor(Color.WHITE); p.setTextSize(dp(10));
            cv.drawText(fmt(c.close),W+dp(4),y+dp(3.5f),p);
            String dt=new SimpleDateFormat(tf.intraday()?"dd MMM HH:mm":"dd MMM yyyy",
                Locale.US).format(new Date(c.timeSec*1000L));
            float tw=p.measureText(dt)+dp(12);
            float bx=Math.max(0,Math.min(W-tw,x-tw/2));
            p.setColor(0xFF363A45); cv.drawRect(bx,H-dp(18),bx+tw,H,p);
            p.setColor(Color.WHITE); p.setTextAlign(Paint.Align.CENTER);
            cv.drawText(dt,bx+tw/2,H-dp(5),p); p.setTextAlign(Paint.Align.LEFT);
        }
        if(replayOn()){
            String lab="▶ REPLAY  "+new SimpleDateFormat(
                tf.intraday()?"dd MMM HH:mm":"dd MMM yyyy",Locale.US)
                .format(new Date(data.get(replayIdx).timeSec*1000L))
                +"  "+(replayIdx+1)+"/"+data.size();
            p.setTextSize(dp(11)); float tw=p.measureText(lab)+dp(16);
            p.setColor(0xCCF7A600); p.setStyle(Paint.Style.FILL);
            cv.drawRoundRect(new RectF((W-tw)/2,dp(6),(W+tw)/2,dp(28)),dp(8),dp(8),p);
            p.setColor(Color.BLACK); p.setTextAlign(Paint.Align.CENTER);
            cv.drawText(lab,W/2,dp(21),p); p.setTextAlign(Paint.Align.LEFT);
        }
        if(drawMode!=DrawMode.NONE){
            p.setColor(0xFFFFEB3B); p.setTextSize(dp(11)); p.setStyle(Paint.Style.FILL);
            String hint;
            if(drawMode==DrawMode.HLINE)hint="Tap to place line";
            else if(drawMode==DrawMode.TEXT)hint="Tap to place text";
            else hint=pendingPt==null?"Tap first point":"Tap second point";
            cv.drawText(hint,dp(8),dp(16),p);
        }
    }

    void drawCompare(Canvas cv,int s,int e,float cw,float W,float priceH){
        if(compareData==null||compareData.isEmpty())return;
        double[] mainPct=new double[e-s], compPct=new double[e-s];
        double baseMain=Double.NaN,baseComp=Double.NaN;
        for(int i=s;i<e;i++){
            Double cc=compareCloseAt(data.get(i).timeSec);
            if(Double.isNaN(baseMain)&&cc!=null){
                baseMain=data.get(i).close; baseComp=cc; }
            mainPct[i-s]=Double.isNaN(baseMain)?Double.NaN
                :(data.get(i).close/baseMain-1)*100;
            compPct[i-s]=(cc==null||Double.isNaN(baseComp))?Double.NaN
                :(cc/baseComp-1)*100;
        }
        double mn=0,mx=0;
        for(int i=0;i<e-s;i++){
            if(!Double.isNaN(mainPct[i])){ mn=Math.min(mn,mainPct[i]); mx=Math.max(mx,mainPct[i]); }
            if(!Double.isNaN(compPct[i])){ mn=Math.min(mn,compPct[i]); mx=Math.max(mx,compPct[i]); }
        }
        if(mx==mn){mx+=1;mn-=1;}
        double pad=(mx-mn)*0.1; mx+=pad; mn-=pad;
        // zero line
        float y0=(float)(priceH-(0-mn)/(mx-mn)*priceH);
        p.setColor(AXIS); p.setStrokeWidth(1); p.setStyle(Paint.Style.FILL);
        p.setPathEffect(new DashPathEffect(new float[]{dp(3),dp(4)},0));
        cv.drawLine(0,y0,W,y0,p); p.setPathEffect(null);
        drawPctLine(cv,s,cw,priceH,mainPct,mn,mx,0xFF90CAF9,dp(1.1f));
        drawPctLine(cv,s,cw,priceH,compPct,mn,mx,0xFFFF9800,dp(1.8f));
        double lastMain=lastValid(mainPct), lastComp=lastValid(compPct);
        p.setTextSize(dp(11)); p.setStyle(Paint.Style.FILL);
        String lab=compareLabel+" "+String.format(Locale.US,"%+.2f%%",lastComp)
            +"   "+symbolLabel+" "+String.format(Locale.US,"%+.2f%%",lastMain);
        float tw=p.measureText(lab)+dp(14);
        p.setColor(0xCC1E222D);
        cv.drawRoundRect(new RectF(dp(6),dp(22),dp(6)+tw,dp(42)),dp(6),dp(6),p);
        p.setColor(0xFFFF9800); cv.drawText(lab,dp(13),dp(36),p);
    }
    double lastValid(double[] a){
        for(int i=a.length-1;i>=0;i--)if(!Double.isNaN(a[i]))return a[i];
        return 0; }
    void drawPctLine(Canvas cv,int s,float cw,float priceH,double[] pct,
                     double mn,double mx,int color,float width){
        Path path=new Path(); boolean st=false;
        for(int i=0;i<pct.length;i++){ if(Double.isNaN(pct[i]))continue;
            float x=xOf(s+i,s,cw);
            float y=(float)(priceH-(pct[i]-mn)/(mx-mn)*priceH);
            if(!st){path.moveTo(x,y);st=true;} else path.lineTo(x,y); }
        p.setColor(color); p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(width);
        cv.drawPath(path,p); p.setStyle(Paint.Style.FILL);
    }
    Double compareCloseAt(long timeSec){
        int lo=0,hi=compareData.size()-1,ans=-1;
        while(lo<=hi){ int mid=(lo+hi)/2;
            if(compareData.get(mid).timeSec<=timeSec){ ans=mid; lo=mid+1; }
            else hi=mid-1; }
        return ans<0?null:compareData.get(ans).close;
    }

    long tfSeconds(){
        switch(tf){ case M1:return 60; case M5:return 300; case M15:return 900;
            case M30:return 1800; case H1:return 3600; case H4:return 14400;
            case D1:return 86400; case W1:return 604800; default:return 2592000; }
    }
    public String barCountdown(){
        if(data.isEmpty()||replayOn())return "";
        long sec=tfSeconds();
        long rem=data.get(data.size()-1).timeSec+sec-System.currentTimeMillis()/1000L;
        if(rem<=0||rem>=sec)return "";
        if(rem>=3600)return String.format(Locale.US,"%d:%02d:%02d",
            rem/3600,(rem%3600)/60,rem%60);
        return String.format(Locale.US,"%02d:%02d",rem/60,rem%60);
    }
    String fmtVol(double v){ if(v>=1e9)return String.format(Locale.US,"%.2fB",v/1e9);
        if(v>=1e6)return String.format(Locale.US,"%.2fM",v/1e6);
        if(v>=1e3)return String.format(Locale.US,"%.1fK",v/1e3); return ""+(long)v; }
    public String indicatorLegend(){
        if(data.isEmpty())return "";
        int i=crosshair&&crossIdx>=0&&crossIdx<data.size()?crossIdx:limit()-1;
        StringBuilder sb=new StringBuilder();
        if(showVol)sb.append("Vol ").append(fmtVol(data.get(i).volume));
        if(showSMA)sb.append(line(sb)).append("SMA ").append(v(sma20,i))
            .append(" / ").append(v(sma50,i)).append(" / ").append(v(sma200,i));
        if(showEMA)sb.append(line(sb)).append("EMA ").append(v(ema9,i))
            .append(" / ").append(v(ema21,i));
        if(showBB)sb.append(line(sb)).append("BB ").append(v(bbU,i))
            .append(" / ").append(v(bbL,i));
        if(showVWAP)sb.append(line(sb)).append("VWAP ").append(v(vwap,i));
        if(showIchi)sb.append(line(sb)).append("Ichimoku ").append(v(ichiTen,i))
            .append(" / ").append(v(ichiKij,i));
        if(showRSI)sb.append(line(sb)).append("RSI ").append(v(rsi,i));
        if(showMACD)sb.append(line(sb)).append("MACD ").append(v(macd,i));
        if(showStoch)sb.append(line(sb)).append("Stoch ").append(v(stochK,i))
            .append(" / ").append(v(stochD,i));
        if(showATR)sb.append(line(sb)).append("ATR ").append(v(atr,i));
        return sb.toString();
    }
    String line(StringBuilder sb){ return sb.length()>0?"\n":""; }
    String v(double[] a,int i){
        return a==null||i>=a.length||Double.isNaN(a[i])?"—":fmt(a[i]); }
    void drawDrawings(Canvas cv,int s,int e,float cw,float W,float priceH){
        if(drawingsHidden)return;
        p.setColor(0xFFFFEB3B); p.setStrokeWidth(dp(1.4f)); p.setStyle(Paint.Style.STROKE);
        for(double[] t:trends)
            cv.drawLine(xOf((int)t[0],s,cw),yOf(t[1],priceH),
                        xOf((int)t[2],s,cw),yOf(t[3],priceH),p);
        for(double[] r:rects){
            float x1=xOf((int)r[0],s,cw),x2=xOf((int)r[2],s,cw);
            float y1=yOf(r[1],priceH),y2=yOf(r[3],priceH);
            p.setColor(0x332962FF); p.setStyle(Paint.Style.FILL);
            cv.drawRect(Math.min(x1,x2),Math.min(y1,y2),Math.max(x1,x2),Math.max(y1,y2),p);
            p.setColor(0xFF2962FF); p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(dp(1.2f));
            cv.drawRect(Math.min(x1,x2),Math.min(y1,y2),Math.max(x1,x2),Math.max(y1,y2),p);
        }
        double[] levels={0,0.236,0.382,0.5,0.618,0.786,1};
        int[] fibCols={0xFF787B86,0xFFF23645,0xFFFF9800,0xFF089981,
                       0xFF2962FF,0xFFAB47BC,0xFF787B86};
        p.setTextSize(dp(9));
        for(double[] f:fibs){
            float x1=xOf((int)f[0],s,cw),x2=xOf((int)f[2],s,cw);
            float xa=Math.min(x1,x2),xb=Math.max(x1,x2);
            for(int i=0;i<levels.length;i++){
                double price=f[1]+(f[3]-f[1])*levels[i];
                float y=yOf(price,priceH);
                p.setColor(fibCols[i]); p.setStrokeWidth(dp(1));
                p.setStyle(Paint.Style.STROKE);
                cv.drawLine(xa,y,xb,y,p);
                p.setStyle(Paint.Style.FILL);
                cv.drawText(String.format(Locale.US,"%.3f  %s",levels[i],fmt(price)),
                    xa+dp(3),y-dp(2),p);
            }
            p.setColor(0xFFFFEB3B); p.setStyle(Paint.Style.STROKE);
            p.setStrokeWidth(1);
            p.setPathEffect(new DashPathEffect(new float[]{dp(3),dp(3)},0));
            cv.drawLine(x1,yOf(f[1],priceH),x2,yOf(f[3],priceH),p);
            p.setPathEffect(null);
        }
        p.setStyle(Paint.Style.FILL);
        for(Double hl:hlines){ float y=yOf(hl,priceH);
            p.setColor(0xFFFFEB3B); p.setStrokeWidth(1);
            p.setPathEffect(new DashPathEffect(new float[]{dp(5),dp(4)},0));
            cv.drawLine(0,y,W,y,p); p.setPathEffect(null);
            p.setTextSize(dp(9)); cv.drawText(fmt(hl),dp(4),y-dp(3),p); }
        p.setTextSize(dp(12));
        for(int i=0;i<texts.size();i++){
            float x=xOf((int)texts.get(i)[0],s,cw), y=yOf(texts.get(i)[1],priceH);
            String lab=textLabels.get(i);
            float tw=p.measureText(lab)+dp(12);
            p.setColor(0xCC2962FF);
            cv.drawRoundRect(new RectF(x,y-dp(18),x+tw,y),dp(5),dp(5),p);
            p.setColor(Color.WHITE); cv.drawText(lab,x+dp(6),y-dp(5),p);
        }
        if(measure!=null){
            float x1=xOf((int)measure[0],s,cw),x2=xOf((int)measure[2],s,cw);
            float y1=yOf(measure[1],priceH),y2=yOf(measure[3],priceH);
            boolean up=measure[3]>=measure[1];
            p.setColor(up?0x33089981:0x33F23645); p.setStyle(Paint.Style.FILL);
            cv.drawRect(Math.min(x1,x2),Math.min(y1,y2),Math.max(x1,x2),Math.max(y1,y2),p);
            p.setColor(up?UP:DOWN); p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(dp(1.2f));
            cv.drawRect(Math.min(x1,x2),Math.min(y1,y2),Math.max(x1,x2),Math.max(y1,y2),p);
            double dpv=measure[3]-measure[1];
            double pct=measure[1]==0?0:dpv/measure[1]*100;
            int bars=(int)Math.abs(measure[2]-measure[0]);
            String lab=String.format(Locale.US,"%s%+.2f (%+.2f%%) · %d bars",
                up?"▲ ":"▼ ",dpv,pct,bars);
            p.setTextSize(dp(11)); p.setStyle(Paint.Style.FILL);
            float tw=p.measureText(lab)+dp(14);
            float bx=Math.max(0,Math.min(W-tw,(x1+x2)/2-tw/2));
            float by=Math.min(y1,y2)-dp(26); if(by<0)by=Math.max(y1,y2)+dp(6);
            p.setColor(up?UP:DOWN);
            cv.drawRoundRect(new RectF(bx,by,bx+tw,by+dp(20)),dp(6),dp(6),p);
            p.setColor(Color.WHITE); cv.drawText(lab,bx+dp(7),by+dp(14),p);
        }
        if(pendingPt!=null){ p.setColor(0xFFFFEB3B); p.setStyle(Paint.Style.FILL);
            cv.drawCircle(xOf((int)pendingPt[0],s,cw),yOf(pendingPt[1],priceH),dp(4),p); }
    }
    float xOf(int i,int s,float cw){ return (i-s)*cw+cw/2; }
    float yOf(double v,float priceH){
        return (float)(priceH-(trans(v)-gLoT)/(gHiT-gLoT)*priceH); }
    void drawLine(Canvas cv,int s,int e,float cw,float priceH,double[] arr,int color){
        if(arr==null)return; Path path=new Path(); boolean st=false;
        for(int i=s;i<e;i++){ if(Double.isNaN(arr[i]))continue;
            float x=xOf(i,s,cw), y=yOf(arr[i],priceH);
            if(!st){path.moveTo(x,y);st=true;} else path.lineTo(x,y); }
        p.setColor(color); p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(dp(1.2f));
        cv.drawPath(path,p); p.setStyle(Paint.Style.FILL);
    }
    void drawPane(Canvas cv,int s,int e,float cw,float W,float top,float h,
                  double[] arr,double mn,double mx,int color,String label,double[] levels){
        p.setColor(GRID); p.setStyle(Paint.Style.FILL); cv.drawLine(0,top,W,top,p);
        for(double lv:levels){ float y=(float)(top+h-(lv-mn)/(mx-mn)*h);
            p.setColor(GRID); cv.drawLine(0,y,W,y,p);
            p.setColor(AXIS); p.setTextSize(dp(9)); cv.drawText(""+(int)lv,W+dp(4),y+dp(3),p); }
        p.setColor(AXIS); p.setTextSize(dp(9)); cv.drawText(label,dp(6),top+dp(12),p);
        drawPaneLine(cv,s,e,cw,top,h,arr,mn,mx,color);
    }
    void drawPaneLine(Canvas cv,int s,int e,float cw,float top,float h,
                      double[] arr,double mn,double mx,int color){
        if(arr==null)return; Path path=new Path(); boolean st=false;
        for(int i=s;i<e;i++){ if(Double.isNaN(arr[i]))continue;
            float x=xOf(i,s,cw), y=(float)(top+h-(arr[i]-mn)/(mx-mn)*h);
            if(!st){path.moveTo(x,y);st=true;} else path.lineTo(x,y); }
        p.setColor(color); p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(dp(1.2f));
        cv.drawPath(path,p); p.setStyle(Paint.Style.FILL);
    }
}
