package com.youssef.openbar;
import java.util.List;
/** Pure-math indicators. Series results align with input; NaN = not enough data. */
public final class Indicators {
    private Indicators(){}
    public static double[] closes(List<Candle> c){
        double[] o=new double[c.size()];
        for(int i=0;i<c.size();i++)o[i]=c.get(i).close;
        return o;
    }
    public static double[] sma(double[] v,int period){
        double[] o=new double[v.length]; double sum=0;
        for(int i=0;i<v.length;i++){ sum+=v[i]; if(i>=period)sum-=v[i-period];
            o[i]=i>=period-1?sum/period:Double.NaN; }
        return o;
    }
    public static double[] ema(double[] v,int period){
        double[] o=new double[v.length]; double k=2.0/(period+1), prev=Double.NaN, sum=0;
        for(int i=0;i<v.length;i++){
            if(i<period){ sum+=v[i]; o[i]=Double.NaN;
                if(i==period-1){ prev=sum/period; o[i]=prev; } }
            else { prev=v[i]*k+prev*(1-k); o[i]=prev; }
        }
        return o;
    }
    /** RSI Wilder series. */
    public static double[] rsiSeries(double[] cl,int period){
        double[] o=new double[cl.length];
        for(int i=0;i<o.length;i++)o[i]=Double.NaN;
        if(cl.length<=period)return o;
        double ag=0,al=0;
        for(int i=1;i<=period;i++){ double d=cl[i]-cl[i-1];
            if(d>0)ag+=d; else al-=d; }
        ag/=period; al/=period;
        o[period]=al==0?(ag==0?50:100):100-100/(1+ag/al);
        for(int i=period+1;i<cl.length;i++){ double d=cl[i]-cl[i-1];
            ag=(ag*(period-1)+(d>0?d:0))/period;
            al=(al*(period-1)+(d<0?-d:0))/period;
            o[i]=al==0?(ag==0?50:100):100-100/(1+ag/al);
        }
        return o;
    }
    public static double rsi(double[] cl,int period){
        double[] s=rsiSeries(cl,period);
        return s.length==0?Double.NaN:s[s.length-1];
    }
    /** MACD 12,26,9. Returns {macd, signal, histogram}. */
    public static double[][] macd(double[] cl){
        double[] e12=emaRaw(cl,12), e26=emaRaw(cl,26);
        double[] m=new double[cl.length];
        for(int i=0;i<cl.length;i++) m[i]=i>=25?e12[i]-e26[i]:Double.NaN;
        // signal: EMA9 of macd from first valid point
        double[] sig=new double[cl.length], hist=new double[cl.length];
        double k=2.0/10, prev=Double.NaN, sum=0; int cnt=0;
        for(int i=0;i<cl.length;i++){
            sig[i]=Double.NaN; hist[i]=Double.NaN;
            if(Double.isNaN(m[i]))continue;
            if(cnt<9){ sum+=m[i]; cnt++;
                if(cnt==9){ prev=sum/9; sig[i]=prev; } }
            else { prev=m[i]*k+prev*(1-k); sig[i]=prev; }
            if(!Double.isNaN(sig[i])) hist[i]=m[i]-sig[i];
        }
        return new double[][]{m,sig,hist};
    }
    static double[] emaRaw(double[] v,int period){
        double[] o=new double[v.length]; double k=2.0/(period+1);
        double prev=v.length>0?v[0]:0;
        for(int i=0;i<v.length;i++){ prev=i==0?v[0]:v[i]*k+prev*(1-k); o[i]=prev; }
        return o;
    }
    /** Bollinger Bands 20,2. Returns {upper, middle, lower}. */
    public static double[][] bollinger(double[] cl,int period,double mult){
        double[] mid=sma(cl,period);
        double[] up=new double[cl.length], lo=new double[cl.length];
        for(int i=0;i<cl.length;i++){
            if(Double.isNaN(mid[i])){ up[i]=lo[i]=Double.NaN; continue; }
            double ss=0; for(int j=i-period+1;j<=i;j++){ double d=cl[j]-mid[i]; ss+=d*d; }
            double sd=Math.sqrt(ss/period);
            up[i]=mid[i]+mult*sd; lo[i]=mid[i]-mult*sd;
        }
        return new double[][]{up,mid,lo};
    }
    /** VWAP of typical price. If resetDaily, cumulative sums reset each
     *  Africa/Cairo calendar day (intraday session VWAP); otherwise the
     *  anchor is the first bar of the series. NaN while cumulative volume is 0. */
    public static double[] vwap(List<Candle> c,boolean resetDaily){
        double[] o=new double[c.size()];
        double cumPV=0,cumV=0; long curDay=Long.MIN_VALUE;
        for(int i=0;i<c.size();i++){ Candle b=c.get(i);
            if(resetDaily){ long day=(b.timeSec+2*3600)/86400L;
                if(day!=curDay){ curDay=day; cumPV=0; cumV=0; } }
            double tp=(b.high+b.low+b.close)/3.0;
            cumPV+=tp*b.volume; cumV+=b.volume;
            o[i]=cumV>0?cumPV/cumV:Double.NaN;
        }
        return o;
    }
    /** Stochastic 14,3,3. Returns {smoothed %K, %D}. */
    public static double[][] stochastic(List<Candle> c,int period,int smoothK,int smoothD){
        int n=c.size(); double[] raw=new double[n];
        for(int i=0;i<n;i++){
            if(i<period-1){ raw[i]=Double.NaN; continue; }
            double hi=-1e18,lo=1e18;
            for(int j=i-period+1;j<=i;j++){ hi=Math.max(hi,c.get(j).high);
                lo=Math.min(lo,c.get(j).low); }
            raw[i]=hi==lo?50:100*(c.get(i).close-lo)/(hi-lo);
        }
        double[] k=smaNan(raw,smoothK);
        double[] d=smaNan(k,smoothD);
        return new double[][]{k,d};
    }
    /** SMA that stays NaN until a full window of non-NaN values exists. */
    static double[] smaNan(double[] v,int period){
        double[] o=new double[v.length];
        for(int i=0;i<v.length;i++){ o[i]=Double.NaN;
            if(i<period-1)continue;
            double sum=0; boolean ok=true;
            for(int j=i-period+1;j<=i;j++){
                if(Double.isNaN(v[j])){ ok=false; break; } sum+=v[j]; }
            if(ok)o[i]=sum/period;
        }
        return o;
    }
    /** ATR with Wilder smoothing. First value at index period-1 is the
     *  simple mean of the first `period` true ranges (TR[0]=H-L). */
    public static double[] atr(List<Candle> c,int period){
        int n=c.size(); double[] o=new double[n];
        for(int i=0;i<n;i++)o[i]=Double.NaN;
        if(n<period)return o;
        double sum=0,prev=Double.NaN;
        for(int i=0;i<n;i++){ Candle b=c.get(i);
            double tr;
            if(i==0)tr=b.high-b.low;
            else { double pc=c.get(i-1).close;
                tr=Math.max(b.high-b.low,
                    Math.max(Math.abs(b.high-pc),Math.abs(b.low-pc))); }
            if(i<period){ sum+=tr;
                if(i==period-1){ prev=sum/period; o[i]=prev; } }
            else { prev=(prev*(period-1)+tr)/period; o[i]=prev; }
        }
        return o;
    }
    /** Ichimoku 9/26/52. Returns {tenkan, kijun, senkouA, senkouB, chikou}
     *  aligned to plot index: senkou spans are shifted +26 bars (value at i
     *  computed from data at i-26), chikou at i is close[i+26]. */
    public static double[][] ichimoku(List<Candle> c){
        int n=c.size();
        double[] ten=midpoint(c,9), kij=midpoint(c,26), mid52=midpoint(c,52);
        double[] sA=new double[n], sB=new double[n], chi=new double[n];
        for(int i=0;i<n;i++){
            sA[i]=sB[i]=chi[i]=Double.NaN;
            int src=i-26;
            if(src>=0){
                if(!Double.isNaN(ten[src])&&!Double.isNaN(kij[src]))
                    sA[i]=(ten[src]+kij[src])/2;
                sB[i]=mid52[src];
            }
            if(i+26<n)chi[i]=c.get(i+26).close;
        }
        return new double[][]{ten,kij,sA,sB,chi};
    }
    static double[] midpoint(List<Candle> c,int period){
        int n=c.size(); double[] o=new double[n];
        for(int i=0;i<n;i++){
            if(i<period-1){ o[i]=Double.NaN; continue; }
            double hi=-1e18,lo=1e18;
            for(int j=i-period+1;j<=i;j++){ hi=Math.max(hi,c.get(j).high);
                lo=Math.min(lo,c.get(j).low); }
            o[i]=(hi+lo)/2;
        }
        return o;
    }
}
