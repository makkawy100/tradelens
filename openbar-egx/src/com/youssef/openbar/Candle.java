package com.youssef.openbar;

/** One OHLCV bar. timeSec is epoch seconds (bar start, as Yahoo returns it). */
public final class Candle {
    public final long timeSec;
    public final double open;
    public final double high;
    public final double low;
    public final double close;
    public final double volume;

    public Candle(long timeSec, double open, double high, double low,
                  double close, double volume) {
        this.timeSec = timeSec;
        this.open = open;
        this.high = high;
        this.low = low;
        this.close = close;
        this.volume = volume;
    }

    public boolean isUp() {
        return close >= open;
    }
}
