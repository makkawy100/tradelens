package com.youssef.openbar;
import org.json.*;
import java.io.*;
import java.net.*;
import java.util.*;
public class YahooClient {
    public enum TF {
        M1("1m","5d","1m",0), M5("5m","1mo","5m",0), M15("15m","1mo","15m",0),
        M30("30m","1mo","30m",0), H1("1H","3mo","60m",0), H4("4H","6mo","60m",4),
        D1("1D","5y","1d",0), W1("1W","max","1wk",0), MO1("1M","max","1mo",0);
        public final String label, range, interval; public final int resample;
        TF(String l,String r,String i,int rs){label=l;range=r;interval=i;resample=rs;}
        public boolean intraday(){ return ordinal()<=H4.ordinal(); }
    }
    public static class Result {
        public List<Candle> candles; public String name="", currency="";
        public double dayHigh=Double.NaN, dayLow=Double.NaN, w52High=Double.NaN, w52Low=Double.NaN;
    }
    public static class Unavailable extends Exception { Unavailable(String m){super(m);} }

    public static Result fetch(String symbol, TF tf) throws Exception {
        String sym=symbol;
        if (tf.intraday() && Symbols.isEgx(symbol)) {
            String isin=Symbols.isinOf(symbol);
            if (isin!=null) sym=isin+".CA";
            else {
                // No verified ISIN mapping: still try the ticker form once.
                try { Result r=fetchRaw(sym,tf.range,tf.interval);
                      if(tf.resample>0) r.candles=resample(r.candles,tf.resample);
                      return r;
                } catch (Unavailable e) {
                    throw new Unavailable("Intraday ("+tf.label+") not available for "+
                        Symbols.display(symbol)+" on Yahoo (no ISIN feed). "+
                        "1D / 1W / 1M work. Intraday works for "+Symbols.intradayCount()+
                        " EGX symbols incl. COMI, SWDY, TMGH, ETEL, HRHO, FWRY.");
                }
            }
        }
        Result r;
        try { r=fetchRaw(sym,tf.range,tf.interval); }
        catch (Unavailable e) {
            // Intraday-only EGX symbols: daily ticker 404s; rebuild from ISIN hourly.
            if (!tf.intraday() && Symbols.isEgx(symbol) && Symbols.isinOf(symbol)!=null) {
                Result h=fetchRaw(Symbols.isinOf(symbol)+".CA","2y","60m");
                h.candles=groupByPeriod(h.candles,tf);
                if (!h.candles.isEmpty()) return h;
            }
            throw e;
        }
        if (tf.resample>0) r.candles=resample(r.candles,tf.resample);
        if (!tf.intraday() && r.candles.size()<5) {
            // Yahoo daily/weekly is broken for some symbols (^CASE30, ISIN forms):
            // rebuild from hourly bars grouped by Cairo calendar period.
            try {
                String src=sym;
                if (Symbols.isEgx(symbol)&&Symbols.isinOf(symbol)!=null)
                    src=Symbols.isinOf(symbol)+".CA";
                Result h=fetchRaw(src,"2y","60m");
                List<Candle> grouped=groupByPeriod(h.candles,tf);
                if (grouped.size()>r.candles.size()){ h.candles=grouped; return h; }
            } catch (Exception ignored) {}
        }
        if (r.candles.isEmpty()) throw new Unavailable("No "+tf.label+" data for "+Symbols.display(symbol));
        return r;
    }
    /** Aggregate n consecutive bars into one (for 4H from 1H). */
    public static List<Candle> resample(List<Candle> in,int n){
        List<Candle> out=new ArrayList<Candle>();
        for(int i=0;i<in.size();i+=n){
            Candle f=in.get(i); double hi=f.high,lo=f.low,vol=0; Candle last=f;
            for(int j=i;j<Math.min(i+n,in.size());j++){ Candle c=in.get(j);
                hi=Math.max(hi,c.high); lo=Math.min(lo,c.low); vol+=c.volume; last=c; }
            out.add(new Candle(f.timeSec,f.open,hi,lo,last.close,vol));
        }
        return out;
    }
    /** Group intraday bars into daily/weekly/monthly (Africa/Cairo, UTC+2). */
    public static List<Candle> groupByPeriod(List<Candle> in,TF tf){
        List<Candle> out=new ArrayList<Candle>();
        long curKey=Long.MIN_VALUE; Candle agg=null;
        for(Candle c:in){
            java.util.Calendar cal=java.util.Calendar.getInstance(
                java.util.TimeZone.getTimeZone("Africa/Cairo"));
            cal.setTimeInMillis(c.timeSec*1000L);
            long key;
            if(tf==TF.MO1) key=cal.get(java.util.Calendar.YEAR)*12L+cal.get(java.util.Calendar.MONTH);
            else if(tf==TF.W1) key=(c.timeSec+2*3600)/(7*86400L);
            else key=(c.timeSec+2*3600)/86400L;
            if(key!=curKey){ if(agg!=null)out.add(agg);
                agg=new Candle(c.timeSec,c.open,c.high,c.low,c.close,c.volume); curKey=key; }
            else agg=new Candle(agg.timeSec,agg.open,Math.max(agg.high,c.high),
                Math.min(agg.low,c.low),c.close,agg.volume+c.volume);
        }
        if(agg!=null)out.add(agg);
        return out;
    }
    public static Result fetchRaw(String sym,String range,String interval) throws Exception {
        String url="https://query1.finance.yahoo.com/v8/finance/chart/"+
            URLEncoder.encode(sym,"UTF-8")+"?range="+range+"&interval="+interval;
        HttpURLConnection c=(HttpURLConnection)new URL(url).openConnection();
        c.setRequestProperty("User-Agent","Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36");
        c.setConnectTimeout(15000); c.setReadTimeout(25000);
        if(c.getResponseCode()!=200) throw new Unavailable("No data for "+sym+" (HTTP "+c.getResponseCode()+")");
        StringBuilder sb=new StringBuilder();
        BufferedReader br=new BufferedReader(new InputStreamReader(c.getInputStream(),"UTF-8"));
        String line; while((line=br.readLine())!=null)sb.append(line);
        br.close();
        JSONObject root=new JSONObject(sb.toString());
        JSONArray res=root.getJSONObject("chart").optJSONArray("result");
        if(res==null||res.length()==0) throw new Unavailable("No data for "+sym);
        JSONObject r=res.getJSONObject(0);
        Result out=new Result();
        JSONObject meta=r.optJSONObject("meta");
        if(meta!=null){
            out.name=meta.optString("longName",meta.optString("shortName",""));
            out.currency=meta.optString("currency","");
            out.dayHigh=meta.optDouble("regularMarketDayHigh",Double.NaN);
            out.dayLow=meta.optDouble("regularMarketDayLow",Double.NaN);
            out.w52High=meta.optDouble("fiftyTwoWeekHigh",Double.NaN);
            out.w52Low=meta.optDouble("fiftyTwoWeekLow",Double.NaN);
        }
        JSONArray ts=r.optJSONArray("timestamp");
        JSONObject q=r.getJSONObject("indicators").getJSONArray("quote").getJSONObject(0);
        JSONArray o=q.getJSONArray("open"),h=q.getJSONArray("high"),l=q.getJSONArray("low"),
                  cl=q.getJSONArray("close"),v=q.optJSONArray("volume");
        out.candles=new ArrayList<Candle>();
        if(ts!=null)for(int i=0;i<ts.length();i++){
            if(o.isNull(i)||h.isNull(i)||l.isNull(i)||cl.isNull(i))continue;
            out.candles.add(new Candle(ts.getLong(i),o.getDouble(i),h.getDouble(i),
                l.getDouble(i),cl.getDouble(i),(v!=null&&!v.isNull(i))?v.getDouble(i):0));
        }
        if(out.candles.isEmpty()) throw new Unavailable("No candles for "+sym);
        return out;
    }
    /** {last, %change vs prev daily close, dayVolume} — EGX intraday-aware for last price. */
    public static double[] quote(String symbol) throws Exception {
        Result r;
        try { r=fetchRaw(symbol,"5d","1d"); }
        catch (Unavailable e) {
            if (Symbols.isEgx(symbol)&&Symbols.isinOf(symbol)!=null) {
                Result h=fetchRaw(Symbols.isinOf(symbol)+".CA","1mo","60m");
                List<Candle> daily=groupByPeriod(h.candles,TF.D1);
                int n=daily.size();
                double last=daily.get(n-1).close;
                double prev=n>1?daily.get(n-2).close:last;
                return new double[]{last,prev==0?0:(last-prev)/prev*100.0,daily.get(n-1).volume};
            }
            throw e;
        }
        int n=r.candles.size();
        double last=r.candles.get(n-1).close, vol=r.candles.get(n-1).volume;
        double prev=n>1?r.candles.get(n-2).close:last;
        // EGX daily last bar can lag intraday; prefer ISIN last price when mapped
        if(Symbols.isEgx(symbol)&&Symbols.isinOf(symbol)!=null){
            try{ Result ir=fetchRaw(Symbols.isinOf(symbol)+".CA","1d","15m");
                 last=ir.candles.get(ir.candles.size()-1).close; }catch(Exception ignored){}
        }
        return new double[]{last,prev==0?0:(last-prev)/prev*100.0,vol};
    }
    /** ~1 month of daily closes for sparklines. */
    public static double[] spark(String symbol) throws Exception {
        Result r;
        try { r=fetchRaw(symbol,"1mo","1d"); }
        catch (Unavailable e) {
            if (Symbols.isEgx(symbol)&&Symbols.isinOf(symbol)!=null) {
                Result h=fetchRaw(Symbols.isinOf(symbol)+".CA","1mo","60m");
                r=new Result(); r.candles=groupByPeriod(h.candles,TF.D1);
            } else throw e;
        }
        double[] out=new double[r.candles.size()];
        for(int i=0;i<out.length;i++)out[i]=r.candles.get(i).close;
        return out;
    }
    public static double lastPrice(String symbol) throws Exception {
        if(Symbols.isEgx(symbol)&&Symbols.isinOf(symbol)!=null){
            Result ir=fetchRaw(Symbols.isinOf(symbol)+".CA","1d","15m");
            return ir.candles.get(ir.candles.size()-1).close;
        }
        Result r=fetchRaw(symbol,"5d","1d");
        return r.candles.get(r.candles.size()-1).close;
    }
}
