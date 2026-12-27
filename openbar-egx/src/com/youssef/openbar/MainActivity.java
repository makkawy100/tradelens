package com.youssef.openbar;
import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.text.*;
import android.view.*;
import android.view.animation.DecelerateInterpolator;
import android.widget.*;
import java.util.*;
import java.util.concurrent.*;

public class MainActivity extends Activity {
    // theme palette (mutable: dark/light)
    static int BG,PANEL,CARD,TEXT,MUTED,CHIP,DIVIDER;
    static final int UP=0xFF089981, DOWN=0xFFF23645, ACCENT=0xFF2962FF, GOLD=0xFFF7A600;
    boolean dark=true, ar=true;
    int refreshSec=30;
    String L(String a,String e){ return ar?a:e; }

    static final int SCR_CHART=0,SCR_MARKETS=1,SCR_FAV=2,SCR_ALERTS=3,SCR_MORE=4,SCR_SETTINGS=5;
    int screen=SCR_CHART;
    FrameLayout root, sheetWrap, drawerWrap;
    LinearLayout[] screens=new LinearLayout[6];
    LinearLayout bottomNav, drawer, sheetBox;
    ChartView chart; TextView title,subtitle,price,change,ohlc,stats,status;
    LinearLayout tfRow, favList, marketList, filterRow, alertList, moreList, settingsList;
    EditText searchBox, alertPrice;
    ProgressBar spinner; LinearLayout errorBar; TextView errorTxt;
    String symbol="COMI.CA", filterMarket="ALL", sortMode="name";
    YahooClient.TF tf=YahooClient.TF.D1;
    List<String> watch=new ArrayList<String>(), recent=new ArrayList<String>();
    Map<String,double[]> quotes=new ConcurrentHashMap<String,double[]>();
    Map<String,double[]> sparks=new ConcurrentHashMap<String,double[]>();
    ExecutorService pool=Executors.newFixedThreadPool(8);
    Handler ui=new Handler(Looper.getMainLooper());
    float density; int loadSeq=0;
    Runnable autoRefresh;
    // v5: multi-chart panes, compare, replay, landscape side panel
    ChartView[] paneCharts=new ChartView[4];
    TextView[] paneHeads=new TextView[4];
    String[] paneSym={null,"SWDY.CA","HRHO.CA","BTC-USD"};
    YahooClient.TF[] paneTf={YahooClient.TF.D1,YahooClient.TF.D1,
        YahooClient.TF.D1,YahooClient.TF.D1};
    int layoutMode=1, activePane=0, sideTab=0;
    LinearLayout chartGrid, sidePanel, sideList, replayBar, drawTools;
    FrameLayout chartWrap; TextView replayLabel, replayPlayBtn;
    String compareSym=null, drawKey="";
    // v6 TradingView layout
    TextView legendTitle, legendChip, legendInd, tfBtn, clockTv;
    LinearLayout chartArea, leftRail, rightRail, sideDetails;
    boolean panelOpen=false, fullscreen=false;
    int pendingVisible=-1;
    String activeTool="CURSOR";
    Map<String,TextView> railBtns=new HashMap<String,TextView>();
    Runnable clockTick;
    boolean replayPlaying=false; Runnable replayTick;

    float dp(float v){ return v*density; }
    int dpi(float v){ return (int)dp(v); }
    GradientDrawable round(int c,float r){ GradientDrawable g=new GradientDrawable();
        g.setColor(c); g.setCornerRadius(dp(r)); return g; }
    GradientDrawable roundStroke(int c,float r,int stroke){
        GradientDrawable g=round(c,r); g.setStroke(Math.max(1,dpi(1)),stroke); return g; }
    TextView tv(String s,float size,int color,boolean bold){
        TextView t=new TextView(this); t.setText(s); t.setTextSize(size);
        t.setTextColor(color); if(bold)t.setTypeface(Typeface.DEFAULT_BOLD); return t; }
    LinearLayout.LayoutParams lp(int w,int h,float wt){ return new LinearLayout.LayoutParams(w,h,wt); }
    static final int MP=ViewGroup.LayoutParams.MATCH_PARENT, WC=ViewGroup.LayoutParams.WRAP_CONTENT;
    LinearLayout vbox(){ LinearLayout l=new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL); return l; }
    LinearLayout hbox(){ LinearLayout l=new LinearLayout(this);
        l.setOrientation(LinearLayout.HORIZONTAL);
        l.setGravity(Gravity.CENTER_VERTICAL); return l; }
    View divider(){ View v=new View(this); v.setBackgroundColor(DIVIDER);
        v.setLayoutParams(new LinearLayout.LayoutParams(MP,Math.max(1,dpi(0.7f)))); return v; }
    HorizontalScrollView hscroll(View v){ HorizontalScrollView h=new HorizontalScrollView(this);
        h.setHorizontalScrollBarEnabled(false); h.addView(v); return h; }
    void ripple(View v){ android.util.TypedValue out=new android.util.TypedValue();
        getTheme().resolveAttribute(android.R.attr.selectableItemBackground,out,true);
        v.setBackgroundResource(out.resourceId); v.setClickable(true); }

    void applyPalette(){
        if(dark){ BG=0xFF131722; PANEL=0xFF1E222D; CARD=0xFF1E222D; TEXT=0xFFD1D4DC;
            MUTED=0xFF787B86; CHIP=0xFF2A2E39; DIVIDER=0xFF2A2E39; }
        else { BG=0xFFF7F8FA; PANEL=0xFFFFFFFF; CARD=0xFFFFFFFF; TEXT=0xFF131722;
            MUTED=0xFF6A6D78; CHIP=0xFFE9ECF2; DIVIDER=0xFFE0E3EB; }
        ChartView.BG=BG; ChartView.GRID=dark?0xFF2A2E39:0xFFE0E3EB;
        ChartView.AXIS=MUTED;
    }

    protected void onCreate(Bundle b){
        super.onCreate(b); density=getResources().getDisplayMetrics().density;
        loadPrefs(); applyPalette();
        getWindow().setStatusBarColor(BG); getWindow().setNavigationBarColor(PANEL);
        if(Build.VERSION.SDK_INT>=33)
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},1);
        AlertReceiver.schedule(this);

        root=new FrameLayout(this); root.setBackgroundColor(BG);
        root.setLayoutDirection(ar?View.LAYOUT_DIRECTION_RTL:View.LAYOUT_DIRECTION_LTR);
        LinearLayout shell=vbox();
        FrameLayout content=new FrameLayout(this);
        screens[SCR_CHART]=buildChartScreen();
        screens[SCR_MARKETS]=buildMarketsScreen();
        screens[SCR_FAV]=buildFavScreen();
        screens[SCR_ALERTS]=buildAlertsScreen();
        screens[SCR_MORE]=buildMoreScreen();
        screens[SCR_SETTINGS]=buildSettingsScreen();
        for(LinearLayout s:screens){ s.setVisibility(View.GONE); content.addView(s); }
        shell.addView(content,lp(MP,0,1));
        shell.addView(divider());
        bottomNav=buildBottomNav(); shell.addView(bottomNav);
        root.addView(shell);
        buildDrawer(); buildSheet();
        setContentView(root);
        showScreen(SCR_CHART);
        applyOrientation();
        refreshPills(); load(); refreshQuotes();
        scheduleAuto(); startClock();
    }
    public void onConfigurationChanged(android.content.res.Configuration c){
        super.onConfigurationChanged(c); applyOrientation(); }
    boolean isLandscape(){
        return getResources().getConfiguration().orientation
            ==android.content.res.Configuration.ORIENTATION_LANDSCAPE; }
    void applyOrientation(){
        boolean land=isLandscape();
        if(bottomNav!=null)bottomNav.setVisibility(land||fullscreen?View.GONE:View.VISIBLE);
        if(land)panelOpen=true;
        placePanel();
        if(chartGrid!=null)rebuildGrid();
        if(panelOpen)refreshSidePanel();
    }
    void placePanel(){
        if(sidePanel==null||chartArea==null)return;
        ViewGroup parent=(ViewGroup)sidePanel.getParent();
        if(parent!=null)parent.removeView(sidePanel);
        if(!panelOpen){ sidePanel.setVisibility(View.GONE); return; }
        sidePanel.setVisibility(View.VISIBLE);
        if(isLandscape()){
            int idx=Math.max(0,chartArea.getChildCount()-1); // before right rail
            chartArea.addView(sidePanel,idx,new LinearLayout.LayoutParams(dpi(280),MP));
        } else {
            int w=Math.min(dpi(292),(int)(getResources().getDisplayMetrics().widthPixels*0.82));
            FrameLayout.LayoutParams fp=new FrameLayout.LayoutParams(w,MP,Gravity.RIGHT);
            chartWrap.addView(sidePanel,fp);
            sidePanel.setElevation(dp(14));
        }
    }
    void togglePanel(){
        panelOpen=!panelOpen; placePanel();
        if(panelOpen){ refreshSidePanel(); refreshQuotes(); }
    }
    void toggleFullscreen(){
        fullscreen=!fullscreen;
        if(fullscreen)getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        if(bottomNav!=null)bottomNav.setVisibility(fullscreen||isLandscape()?View.GONE:View.VISIBLE);
    }
    void startClock(){
        clockTick=new Runnable(){public void run(){
            if(clockTv!=null){
                java.text.SimpleDateFormat f=new java.text.SimpleDateFormat("HH:mm:ss",Locale.US);
                f.setTimeZone(java.util.TimeZone.getTimeZone("Africa/Cairo"));
                String cd=chart!=null?chart.barCountdown():"";
                clockTv.setText(f.format(new java.util.Date())+" "+L("القاهرة","Cairo")
                    +(cd.length()>0?"  ⏳ "+cd:""));
            }
            ui.postDelayed(this,1000); }};
        ui.postDelayed(clockTick,300);
    }
    boolean marketOpen(){
        java.util.Calendar c=java.util.Calendar.getInstance(
            java.util.TimeZone.getTimeZone("Africa/Cairo"));
        int dow=c.get(java.util.Calendar.DAY_OF_WEEK); // 1=Sun
        int mins=c.get(java.util.Calendar.HOUR_OF_DAY)*60+c.get(java.util.Calendar.MINUTE);
        Symbols.Sym sym=Symbols.get(symbol);
        String m=sym!=null?sym.market:(Symbols.isEgx(symbol)?"EGX":"US");
        if(m.equals("CRYPTO"))return true;
        if(m.equals("EGX")||symbol.contains("CASE")||symbol.contains("EGX"))
            return dow>=1&&dow<=5&&mins>=600&&mins<870; // Sun-Thu 10:00-14:30 Cairo
        if(m.equals("FX"))return dow>=2&&dow<=6;
        return dow>=2&&dow<=6&&mins>=990&&mins<1380; // US approx 16:30-23:00 Cairo
    }
    void updateLegend(){
        if(legendTitle==null)return;
        Symbols.Sym sym=Symbols.get(symbol);
        String mkt=sym!=null?sym.market:(Symbols.isEgx(symbol)?"EGX":"");
        legendTitle.setText(Symbols.nameOf(symbol)+" · "+tf.label
            +(mkt.length()>0?" · "+mkt:""));
        boolean open=marketOpen();
        legendChip.setText(open?L("مفتوح","Open"):L("مغلق","Closed"));
        legendChip.setBackground(round(open?0x33089981:0x33F23645,8));
        legendChip.setTextColor(open?UP:DOWN);
        if(legendInd!=null&&chart!=null)legendInd.setText(chart.indicatorLegend());
        if(tfBtn!=null)tfBtn.setText(tf.label+" ▾\n"+L("الفريم","Interval"));
    }
    protected void onDestroy(){ if(autoRefresh!=null)ui.removeCallbacks(autoRefresh);
        super.onDestroy(); }
    void scheduleAuto(){
        if(autoRefresh!=null)ui.removeCallbacks(autoRefresh);
        if(refreshSec<=0)return;
        autoRefresh=new Runnable(){ public void run(){
            refreshQuotes(); checkAlertsInApp();
            if(screen==SCR_CHART&&!chart.replayOn())load();
            ui.postDelayed(this,refreshSec*1000L); }};
        ui.postDelayed(autoRefresh,refreshSec*1000L);
    }

    // ================= bottom nav =================
    LinearLayout buildBottomNav(){
        LinearLayout nav=hbox(); nav.setBackgroundColor(PANEL);
        nav.setPadding(dpi(4),dpi(4),dpi(4),dpi(6));
        String[][] items={{"📈",L("الشارت","Chart")},{"🌐",L("الأسهم","Markets")},
            {"★",L("المفضلة","Watchlist")},{"🔔",L("التنبيهات","Alerts")},
            {"☰",L("المزيد","More")}};
        final int[] targets={SCR_CHART,SCR_MARKETS,SCR_FAV,SCR_ALERTS,SCR_MORE};
        for(int i=0;i<items.length;i++){
            final int t=targets[i];
            LinearLayout cell=vbox(); cell.setGravity(Gravity.CENTER);
            cell.setTag("nav_"+t); cell.setPadding(0,dpi(4),0,dpi(2));
            TextView ic=tv(items[i][0],19,MUTED,false); ic.setGravity(Gravity.CENTER);
            TextView lb=tv(items[i][1],11,MUTED,true); lb.setGravity(Gravity.CENTER);
            cell.addView(ic); cell.addView(lb);
            cell.setOnClickListener(new View.OnClickListener(){
                public void onClick(View v){ showScreen(t); }});
            nav.addView(cell,lp(0,WC,1));
        }
        return nav;
    }
    void showScreen(int s){
        screen=s;
        for(int i=0;i<screens.length;i++)
            screens[i].setVisibility(i==s?View.VISIBLE:View.GONE);
        for(int i=0;i<bottomNav.getChildCount();i++){
            View c=bottomNav.getChildAt(i);
            boolean on=("nav_"+s).equals(String.valueOf(c.getTag()))
                || (s==SCR_SETTINGS&&"nav_"+SCR_MORE==String.valueOf(c.getTag()));
            if(c instanceof ViewGroup){ ViewGroup g=(ViewGroup)c;
                for(int j=0;j<g.getChildCount();j++)
                    if(g.getChildAt(j) instanceof TextView)
                        ((TextView)g.getChildAt(j)).setTextColor(on?ACCENT:MUTED); }
        }
        if(s==SCR_FAV){ buildFavRows(); refreshQuotes(); }
        if(s==SCR_MARKETS){ buildMarketRows(); refreshQuotes(); }
        if(s==SCR_ALERTS)buildAlertRows();
        if(s==SCR_MORE)buildMoreRows();
        if(s==SCR_SETTINGS)buildSettingsRows();
    }
    public void onBackPressed(){
        if(panelOpen&&!isLandscape()){ togglePanel(); return; }
        if(fullscreen){ toggleFullscreen(); return; }
        if(sheetWrap.getVisibility()==View.VISIBLE){ hideSheet(); return; }
        if(drawerWrap.getVisibility()==View.VISIBLE){ hideDrawer(); return; }
        if(screen!=SCR_CHART){ showScreen(SCR_CHART); return; }
        super.onBackPressed();
    }

    // ================= drawer =================
    void buildDrawer(){
        drawerWrap=new FrameLayout(this); drawerWrap.setVisibility(View.GONE);
        View dim=new View(this); dim.setBackgroundColor(0x99000000);
        dim.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ hideDrawer(); }});
        drawerWrap.addView(dim,new FrameLayout.LayoutParams(MP,MP));
        drawer=vbox(); drawer.setBackgroundColor(PANEL);
        int w=(int)(getResources().getDisplayMetrics().widthPixels*0.82);
        FrameLayout.LayoutParams dlp=new FrameLayout.LayoutParams(w,MP,
            ar?Gravity.END:Gravity.START);
        ScrollView sv=new ScrollView(this);
        LinearLayout body=vbox(); body.setPadding(dpi(16),dpi(20),dpi(16),dpi(20));
        LinearLayout logoRow=hbox(); logoRow.addView(logoView(40));
        TextView logoT=tv(" OpenBar EGX",20,TEXT,true); logoRow.addView(logoT);
        body.addView(logoRow);
        body.addView(tv(L("شارتات البورصة المصرية والعالمية","EGX & global charts"),12,MUTED,false));
        body.addView(spacer(14));
        body.addView(sectionHead(L("الأسواق","Markets")));
        body.addView(menuRow("🇪🇬",L("البورصة المصرية EGX","Egypt EGX"),null,new Runnable(){
            public void run(){ filterMarket="EGX"; hideDrawer(); showScreen(SCR_MARKETS); }}));
        body.addView(menuRow("🇺🇸",L("أمريكا","US Stocks"),null,new Runnable(){
            public void run(){ filterMarket="US"; hideDrawer(); showScreen(SCR_MARKETS); }}));
        body.addView(menuRow("₿",L("كريبتو","Crypto"),null,new Runnable(){
            public void run(){ filterMarket="CRYPTO"; hideDrawer(); showScreen(SCR_MARKETS); }}));
        body.addView(menuRow("📊",L("مؤشرات وذهب","Indices & Gold"),null,new Runnable(){
            public void run(){ filterMarket="INDEX"; hideDrawer(); showScreen(SCR_MARKETS); }}));
        body.addView(menuRow("💱",L("عملات وسلع","FX & Commodities"),null,new Runnable(){
            public void run(){ filterMarket="FX"; hideDrawer(); showScreen(SCR_MARKETS); }}));
        body.addView(spacer(10));
        body.addView(sectionHead(L("أدوات","Tools")));
        body.addView(menuRow("🔔",L("تنبيهات الأسعار","Price Alerts"),
            alerts().isEmpty()?null:""+alerts().size(),new Runnable(){
            public void run(){ hideDrawer(); showScreen(SCR_ALERTS); }}));
        body.addView(menuRow("ƒx",L("المؤشرات الفنية","Indicators"),null,new Runnable(){
            public void run(){ hideDrawer(); showScreen(SCR_CHART); indicatorSheet(); }}));
        body.addView(menuRow("✏️",L("أدوات الرسم","Drawing Tools"),null,new Runnable(){
            public void run(){ hideDrawer(); showScreen(SCR_CHART); drawingSheet(); }}));
        body.addView(menuRow("★",L("المفضلة","Watchlist"),""+watch.size(),new Runnable(){
            public void run(){ hideDrawer(); showScreen(SCR_FAV); }}));
        body.addView(menuRow("▦",L("تخطيط الشارتات","Chart Layout"),
            layoutMode==1?"1":layoutMode==2?"2":"4",new Runnable(){
            public void run(){ hideDrawer(); showScreen(SCR_CHART); layoutSheet(); }}));
        body.addView(menuRow("＋",L("مقارنة رمز","Compare Symbol"),
            compareSym==null?null:Symbols.display(compareSym),new Runnable(){
            public void run(){ hideDrawer(); showScreen(SCR_CHART); compareSheet(); }}));
        body.addView(menuRow("▶",L("إعادة تشغيل الشارت","Bar Replay"),null,new Runnable(){
            public void run(){ hideDrawer(); showScreen(SCR_CHART); toggleReplay(); }}));
        body.addView(spacer(10));
        body.addView(sectionHead(L("إعدادات","Settings")));
        body.addView(menuRow(dark?"🌙":"☀️",L("الثيم","Theme"),
            dark?L("غامق","Dark"):L("فاتح","Light"),new Runnable(){
            public void run(){ dark=!dark; savePrefs(); recreate(); }}));
        body.addView(menuRow("🌐",L("اللغة","Language"),ar?"العربية":"English",new Runnable(){
            public void run(){ ar=!ar; savePrefs(); recreate(); }}));
        body.addView(menuRow("⚙️",L("كل الإعدادات","All Settings"),null,new Runnable(){
            public void run(){ hideDrawer(); showScreen(SCR_SETTINGS); }}));
        sv.addView(body); drawer.addView(sv);
        drawerWrap.addView(drawer,dlp);
        root.addView(drawerWrap,new FrameLayout.LayoutParams(MP,MP));
    }
    View spacer(int h){ View v=new View(this);
        v.setLayoutParams(new LinearLayout.LayoutParams(MP,dpi(h))); return v; }
    TextView sectionHead(String s){
        TextView t=tv(s,12,MUTED,true); t.setPadding(dpi(4),dpi(8),dpi(4),dpi(4));
        return t; }
    View menuRow(String icon,String label,String value,final Runnable r){
        LinearLayout row=hbox(); row.setPadding(dpi(10),dpi(6),dpi(10),dpi(6));
        row.setMinimumHeight(dpi(48));
        TextView ic=tv(icon,17,TEXT,false); ic.setWidth(dpi(36)); ic.setGravity(Gravity.CENTER);
        row.addView(ic);
        row.addView(tv(label,15,TEXT,false),lp(0,WC,1));
        if(value!=null)row.addView(tv(value,13,MUTED,false));
        row.addView(tv(ar?" ‹":" ›",16,MUTED,false));
        ripple(row);
        row.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ r.run(); }});
        return row;
    }
    void showDrawer(){
        drawerWrap.setVisibility(View.VISIBLE);
        float w=drawer.getWidth()>0?drawer.getWidth():
            getResources().getDisplayMetrics().widthPixels*0.82f;
        drawer.setTranslationX(ar?w:-w);
        drawer.animate().translationX(0).setDuration(220)
            .setInterpolator(new DecelerateInterpolator()).start();
    }
    void hideDrawer(){
        float w=drawer.getWidth();
        drawer.animate().translationX(ar?w:-w).setDuration(180)
            .withEndAction(new Runnable(){public void run(){
                drawerWrap.setVisibility(View.GONE); }}).start();
    }

    // ================= bottom sheet menus =================
    void buildSheet(){
        sheetWrap=new FrameLayout(this); sheetWrap.setVisibility(View.GONE);
        View dim=new View(this); dim.setBackgroundColor(0x99000000);
        dim.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ hideSheet(); }});
        sheetWrap.addView(dim,new FrameLayout.LayoutParams(MP,MP));
        sheetBox=vbox(); sheetBox.setBackground(round(PANEL,18));
        sheetBox.setPadding(dpi(8),dpi(8),dpi(8),dpi(16));
        FrameLayout.LayoutParams slp=new FrameLayout.LayoutParams(MP,WC,Gravity.BOTTOM);
        slp.setMargins(dpi(8),0,dpi(8),dpi(8));
        sheetWrap.addView(sheetBox,slp);
        root.addView(sheetWrap,new FrameLayout.LayoutParams(MP,MP));
    }
    void showSheet(String titleText){
        sheetBox.removeAllViews();
        View handle=new View(this); handle.setBackground(round(MUTED,3));
        LinearLayout.LayoutParams hp=new LinearLayout.LayoutParams(dpi(40),dpi(4));
        hp.gravity=Gravity.CENTER_HORIZONTAL; hp.setMargins(0,dpi(2),0,dpi(8));
        handle.setLayoutParams(hp); sheetBox.addView(handle);
        if(titleText!=null){ TextView t=tv(titleText,16,TEXT,true);
            t.setPadding(dpi(14),dpi(2),dpi(14),dpi(8)); sheetBox.addView(t); }
        sheetWrap.setVisibility(View.VISIBLE);
        sheetBox.post(new Runnable(){public void run(){
            sheetBox.setTranslationY(sheetBox.getHeight());
            sheetBox.animate().translationY(0).setDuration(220)
                .setInterpolator(new DecelerateInterpolator()).start(); }});
    }
    void hideSheet(){
        sheetBox.animate().translationY(sheetBox.getHeight()).setDuration(160)
            .withEndAction(new Runnable(){public void run(){
                sheetWrap.setVisibility(View.GONE); }}).start();
    }
    void sheetItem(String icon,String label,String value,boolean checked,final Runnable r){
        LinearLayout row=hbox(); row.setPadding(dpi(12),dpi(4),dpi(12),dpi(4));
        row.setMinimumHeight(dpi(50));
        if(icon!=null){ TextView ic=tv(icon,17,TEXT,false);
            ic.setWidth(dpi(38)); ic.setGravity(Gravity.CENTER); row.addView(ic); }
        row.addView(tv(label,15,TEXT,false),lp(0,WC,1));
        if(value!=null)row.addView(tv(value,13,MUTED,false));
        if(checked)row.addView(tv("  ✓",16,ACCENT,true));
        ripple(row);
        row.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ r.run(); }});
        sheetBox.addView(row);
    }
    void sheetToggle(String label,boolean on,final Runnable r){
        LinearLayout row=hbox(); row.setPadding(dpi(14),dpi(2),dpi(14),dpi(2));
        row.setMinimumHeight(dpi(50));
        row.addView(tv(label,15,TEXT,false),lp(0,WC,1));
        Switch sw=new Switch(this); sw.setChecked(on);
        sw.setOnCheckedChangeListener(new CompoundButton.OnCheckedChangeListener(){
            public void onCheckedChanged(CompoundButton b,boolean c){ r.run(); }});
        row.addView(sw); sheetBox.addView(row);
    }
    void sheetHead(String s){ sheetBox.addView(sectionHead(s)); }


    // ================= chart screen =================
    TextView iconBtn(String s,final Runnable r){
        TextView t=tv(s,19,TEXT,false); t.setGravity(Gravity.CENTER);
        t.setMinWidth(dpi(44)); t.setMinHeight(dpi(44));
        t.setPadding(dpi(6),dpi(6),dpi(6),dpi(6)); ripple(t);
        t.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ r.run(); }});
        return t; }
    ImageView logoView(int sizeDp){
        ImageView iv=new ImageView(this);
        int id=getResources().getIdentifier("ic_launcher","mipmap",getPackageName());
        if(id!=0)iv.setImageResource(id);
        iv.setLayoutParams(new LinearLayout.LayoutParams(dpi(sizeDp),dpi(sizeDp)));
        return iv; }
    TextView pill(String s){
        TextView t=tv(s,13,TEXT,true); t.setGravity(Gravity.CENTER);
        t.setPadding(dpi(13),dpi(7),dpi(13),dpi(7)); t.setMinHeight(dpi(34));
        LinearLayout.LayoutParams p=lp(WC,WC,0); p.setMargins(dpi(3),0,dpi(3),0);
        t.setLayoutParams(p); t.setBackground(round(CHIP,17)); return t; }

    TextView topBtn(String icon,String label,final Runnable r){
        TextView t=tv(icon+"\n"+label,10,TEXT,true);
        t.setGravity(Gravity.CENTER); t.setMinWidth(dpi(46)); t.setMinHeight(dpi(44));
        t.setPadding(dpi(4),dpi(3),dpi(4),dpi(3)); t.setLineSpacing(0,0.95f);
        ripple(t);
        t.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ r.run(); }});
        return t; }
    LinearLayout buildChartScreen(){
        LinearLayout main=vbox();
        main.setLayoutDirection(View.LAYOUT_DIRECTION_LTR); // TV: rail left, panel right
        main.setBackgroundColor(BG);
        // ---- TradingView top toolbar ----
        LinearLayout top=hbox(); top.setBackgroundColor(PANEL);
        top.setPadding(dpi(2),dpi(2),dpi(2),dpi(2));
        top.addView(iconBtn("☰",new Runnable(){public void run(){ showDrawer(); }}));
        top.addView(logoView(28));
        LinearLayout titles=vbox();
        title=tv("COMI ⌕",15,TEXT,true); title.setSingleLine(true);
        subtitle=tv("",10,MUTED,false); subtitle.setSingleLine(true);
        subtitle.setEllipsize(TextUtils.TruncateAt.END);
        titles.addView(title); titles.addView(subtitle);
        titles.setPadding(dpi(6),dpi(2),dpi(6),dpi(2));
        titles.setMinimumWidth(dpi(104)); ripple(titles);
        titles.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ symbolSearchDialog(); }});
        top.addView(titles);
        tfBtn=topBtn(tf.label+" ▾",L("الفريم","Interval"),new Runnable(){
            public void run(){ tfSheet(); }});
        top.addView(tfBtn);
        top.addView(topBtn("🕯",L("النوع","Type"),new Runnable(){
            public void run(){ chartTypeSheet(); }}));
        top.addView(topBtn("ƒx",L("مؤشرات","Indicators"),new Runnable(){
            public void run(){ indicatorSheet(); }}));
        top.addView(topBtn("＋",L("مقارنة","Compare"),new Runnable(){
            public void run(){ compareSheet(); }}));
        top.addView(topBtn("▦",L("تخطيط","Layout"),new Runnable(){
            public void run(){ layoutSheet(); }}));
        top.addView(topBtn("▶",L("إعادة","Replay"),new Runnable(){
            public void run(){ toggleReplay(); }}));
        top.addView(topBtn("★",L("مفضلة","Watch"),new Runnable(){
            public void run(){ toggleFav(symbol); }}));
        top.addView(topBtn("🔔",L("تنبيه","Alert"),new Runnable(){
            public void run(){ showScreen(SCR_ALERTS); }}));
        top.addView(topBtn("⚙",L("إعدادات","Settings"),new Runnable(){
            public void run(){ showScreen(SCR_SETTINGS); }}));
        top.addView(topBtn("⛶",L("كامل","Full"),new Runnable(){
            public void run(){ toggleFullscreen(); }}));
        top.addView(topBtn("≣",L("قائمة","Panel"),new Runnable(){
            public void run(){ togglePanel(); }}));
        main.addView(hscroll(top));
        main.addView(divider());
        main.addView(buildReplayBar());

        paneSym[0]=symbol; paneTf[0]=tf;
        for(int i=0;i<4;i++){
            paneCharts[i]=new ChartView(this);
            paneCharts[i].tf=paneTf[i];
            paneCharts[i].symbolLabel=Symbols.display(paneSym[i]);
            paneCharts[i].listener=makeChartListener(i);
        }
        chart=paneCharts[0];
        chartWrap=new FrameLayout(this);
        chartGrid=vbox();
        chartWrap.addView(chartGrid,new FrameLayout.LayoutParams(MP,MP));
        // ---- legend overlay (inside chart, top-left, TV style) ----
        LinearLayout legend=vbox();
        legend.setBackground(round((PANEL&0x00FFFFFF)|0xD9000000,8));
        legend.setPadding(dpi(9),dpi(6),dpi(9),dpi(6));
        legend.setLayoutDirection(ar?View.LAYOUT_DIRECTION_RTL:View.LAYOUT_DIRECTION_LTR);
        LinearLayout legTop=hbox();
        legendTitle=tv("",13,TEXT,true); legendTitle.setSingleLine(true);
        legendTitle.setEllipsize(TextUtils.TruncateAt.END);
        legendTitle.setMaxWidth(dpi(210));
        legTop.addView(legendTitle);
        legendChip=tv("",10,MUTED,true);
        legendChip.setPadding(dpi(6),dpi(2),dpi(6),dpi(2));
        LinearLayout.LayoutParams chipLp=lp(WC,WC,0);
        chipLp.setMargins(dpi(6),0,dpi(6),0); legendChip.setLayoutParams(chipLp);
        legTop.addView(legendChip);
        legend.addView(legTop);
        ohlc=tv("",11,MUTED,false); ohlc.setSingleLine(true);
        ohlc.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
        legend.addView(ohlc);
        LinearLayout legPrice=hbox();
        legPrice.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
        price=tv("—",17,TEXT,true); price.setSingleLine(true);
        change=tv("",12,MUTED,true); change.setSingleLine(true);
        change.setPadding(dpi(8),0,dpi(8),0);
        legPrice.addView(price); legPrice.addView(change);
        legend.addView(legPrice);
        legendInd=tv("",10,MUTED,false);
        legendInd.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
        legend.addView(legendInd);
        stats=tv("",10,MUTED,false); stats.setSingleLine(true);
        stats.setEllipsize(TextUtils.TruncateAt.END); stats.setMaxWidth(dpi(290));
        legend.addView(stats);
        FrameLayout.LayoutParams legLp=new FrameLayout.LayoutParams(WC,WC,
            Gravity.LEFT|Gravity.TOP);
        legLp.setMargins(dpi(6),dpi(6),dpi(6),dpi(6));
        chartWrap.addView(legend,legLp);
        spinner=new ProgressBar(this); spinner.setVisibility(View.GONE);
        FrameLayout.LayoutParams spl=new FrameLayout.LayoutParams(dpi(44),dpi(44),Gravity.CENTER);
        chartWrap.addView(spinner,spl);

        // ---- chart area: left drawing rail | chart | [panel] | right rail ----
        chartArea=hbox();
        leftRail=buildDrawTools();
        ScrollView railScroll=new ScrollView(this);
        railScroll.setVerticalScrollBarEnabled(false);
        railScroll.setBackgroundColor(PANEL);
        railScroll.addView(leftRail);
        chartArea.addView(railScroll,new LinearLayout.LayoutParams(dpi(48),MP));
        chartArea.addView(chartWrap,lp(0,MP,1));
        sidePanel=buildSidePanel();
        sidePanel.setVisibility(View.GONE);
        rightRail=buildRightRail();
        chartArea.addView(rightRail,new LinearLayout.LayoutParams(dpi(40),MP));
        main.addView(chartArea,lp(MP,0,1));
        main.addView(divider());
        main.addView(buildRangeRow());

        errorBar=hbox(); errorBar.setVisibility(View.GONE);
        errorBar.setBackground(round(0x33F23645,10));
        errorBar.setPadding(dpi(12),dpi(6),dpi(8),dpi(6));
        errorTxt=tv("",12,DOWN,false);
        errorBar.addView(errorTxt,lp(0,WC,1));
        TextView retry=tv(L("إعادة","Retry"),13,ACCENT,true);
        retry.setPadding(dpi(10),dpi(6),dpi(10),dpi(6)); ripple(retry);
        retry.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ errorBar.setVisibility(View.GONE); load(); }});
        errorBar.addView(retry);
        LinearLayout.LayoutParams ebp=lp(MP,WC,0); ebp.setMargins(dpi(10),dpi(4),dpi(10),0);
        errorBar.setLayoutParams(ebp);
        main.addView(errorBar);

        status=tv("",11,MUTED,false);
        status.setPadding(dpi(14),dpi(3),dpi(14),dpi(6));
        status.setSingleLine(true); status.setEllipsize(TextUtils.TruncateAt.END);
        main.addView(status);
        return main;
    }
    LinearLayout buildRightRail(){
        LinearLayout rail=vbox(); rail.setBackgroundColor(PANEL);
        rail.setPadding(dpi(1),dpi(4),dpi(1),dpi(4));
        String[][] items={{"≣","PANEL"},{"🔔","ALERTS"},{"ℹ","INFO"},
            {"▦","LAYOUT"},{"⚙","SETTINGS"}};
        for(final String[] it:items){
            TextView b=tv(it[0],16,TEXT,false); b.setGravity(Gravity.CENTER);
            b.setMinHeight(dpi(42)); ripple(b);
            b.setOnClickListener(new View.OnClickListener(){
                public void onClick(View v){
                    if(it[1].equals("PANEL"))togglePanel();
                    else if(it[1].equals("ALERTS"))showScreen(SCR_ALERTS);
                    else if(it[1].equals("INFO"))symbolInfoSheet();
                    else if(it[1].equals("LAYOUT"))layoutSheet();
                    else showScreen(SCR_SETTINGS); }});
            rail.addView(b);
        }
        rail.addView(new View(this),lp(MP,0,1));
        TextView full=tv("⛶",16,TEXT,false); full.setGravity(Gravity.CENTER);
        full.setMinHeight(dpi(42)); ripple(full);
        full.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ toggleFullscreen(); }});
        rail.addView(full);
        return rail;
    }
    void tfSheet(){
        showSheet(L("الفريم الزمني","Time Interval"));
        String[][] names={{"دقيقة","1 minute"},{"٥ دقائق","5 minutes"},
            {"١٥ دقيقة","15 minutes"},{"٣٠ دقيقة","30 minutes"},{"ساعة","1 hour"},
            {"٤ ساعات","4 hours"},{"يوم","1 day"},{"أسبوع","1 week"},{"شهر","1 month"}};
        YahooClient.TF[] all=YahooClient.TF.values();
        for(int i=0;i<all.length;i++){ final YahooClient.TF t=all[i];
            sheetItem(null,t.label+"  ·  "+L(names[i][0],names[i][1]),null,tf==t,
                new Runnable(){public void run(){
                    tf=t; chart.tf=t; paneTf[activePane]=t;
                    hideSheet(); refreshPills(); updateLegend(); load(); }});
        }
    }
    // ---- TradingView symbol search modal ----
    void symbolSearchDialog(){
        final Dialog dlg=new Dialog(this);
        LinearLayout box=vbox(); box.setBackground(round(PANEL,16));
        box.setPadding(dpi(14),dpi(14),dpi(14),dpi(10));
        box.setLayoutDirection(ar?View.LAYOUT_DIRECTION_RTL:View.LAYOUT_DIRECTION_LTR);
        box.addView(tv(L("بحث عن رمز","Symbol Search"),17,TEXT,true));
        box.addView(spacer(8));
        final EditText q=new EditText(this);
        q.setHint(L("ابحث بالرمز أو الاسم… COMI / Apple","Search ticker or name…"));
        q.setTextColor(TEXT); q.setHintTextColor(MUTED); q.setSingleLine(true);
        q.setBackground(round(CHIP,10)); q.setPadding(dpi(12),dpi(10),dpi(12),dpi(10));
        box.addView(q);
        final String[] cat={"ALL"};
        LinearLayout chips=hbox(); chips.setPadding(0,dpi(8),0,dpi(4));
        String[][] cats={{"ALL",L("الكل","All")},{"EGX",L("مصر","Egypt")},
            {"US",L("أمريكا","US")},{"CRYPTO",L("كريبتو","Crypto")},
            {"INDEX",L("مؤشرات","Indices")},{"FX",L("عملات","FX")}};
        final List<TextView> chipViews=new ArrayList<TextView>();
        final LinearLayout results=vbox();
        final Runnable[] rebuild=new Runnable[1];
        for(final String[] c:cats){
            TextView p=pill(c[1]); p.setTextSize(12); p.setTag(c[0]);
            chipViews.add(p);
            p.setOnClickListener(new View.OnClickListener(){
                public void onClick(View v){ cat[0]=c[0]; rebuild[0].run(); }});
            chips.addView(p);
        }
        box.addView(hscroll(chips));
        ScrollView sv=new ScrollView(this); sv.addView(results);
        box.addView(sv,new LinearLayout.LayoutParams(MP,dpi(360)));
        rebuild[0]=new Runnable(){public void run(){
            for(TextView p:chipViews){
                boolean on=cat[0].equals(String.valueOf(p.getTag()));
                p.setBackground(round(on?ACCENT:CHIP,17));
                p.setTextColor(on?Color.WHITE:TEXT); }
            results.removeAllViews();
            List<Symbols.Sym> res=Symbols.search(q.getText().toString(),cat[0]);
            results.addView(tv(res.size()+" "+L("رمز","symbols"),11,MUTED,false));
            int shown=0;
            for(final Symbols.Sym s:res){
                LinearLayout row=hbox(); row.setPadding(dpi(8),dpi(7),dpi(8),dpi(7));
                row.setMinimumHeight(dpi(48));
                LinearLayout left=vbox();
                left.addView(tv(s.display+(s.intraday&&"EGX".equals(s.market)?"  ⏱":""),
                    14,TEXT,true));
                TextView nm=tv(ar&&s.nameAr!=null&&s.nameAr.length()>0?s.nameAr:s.nameEn,
                    11,MUTED,false);
                nm.setSingleLine(true); nm.setEllipsize(TextUtils.TruncateAt.END);
                left.addView(nm); row.addView(left,lp(0,WC,1));
                TextView mk=tv(s.market,10,MUTED,true);
                mk.setBackground(round(CHIP,8)); mk.setPadding(dpi(6),dpi(2),dpi(6),dpi(2));
                row.addView(mk);
                if(watch.contains(s.yahoo))row.addView(tv(" ★",13,GOLD,false));
                ripple(row);
                row.setOnClickListener(new View.OnClickListener(){
                    public void onClick(View v){ dlg.dismiss();
                        select(s.yahoo); showScreen(SCR_CHART); }});
                results.addView(row); results.addView(divider());
                if(++shown>=80)break;
            }
            final String query=q.getText().toString().trim().toUpperCase(Locale.US);
            if(query.length()>=2){
                TextView add=tv("+ "+L("إضافة يدوية: ","Add manually: ")+query,14,ACCENT,true);
                add.setPadding(dpi(8),dpi(12),dpi(8),dpi(12)); ripple(add);
                add.setOnClickListener(new View.OnClickListener(){
                    public void onClick(View v){ dlg.dismiss();
                        showSheet(L("إضافة ","Add ")+query);
                        sheetItem("🇪🇬",query+".CA · EGX",null,false,new Runnable(){
                            public void run(){ hideSheet(); addManual(query+".CA"); }});
                        sheetItem("🌐",query+" · US/Crypto",null,false,new Runnable(){
                            public void run(){ hideSheet(); addManual(query); }});
                    }});
                results.addView(add);
            }
        }};
        q.addTextChangedListener(new TextWatcher(){
            public void afterTextChanged(Editable e){ rebuild[0].run(); }
            public void beforeTextChanged(CharSequence s,int a,int b,int c){}
            public void onTextChanged(CharSequence s,int a,int b,int c){} });
        rebuild[0].run();
        dlg.setContentView(box);
        if(dlg.getWindow()!=null){
            dlg.getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(0));
            dlg.getWindow().setLayout(
                (int)(getResources().getDisplayMetrics().widthPixels*0.94),WC);
        }
        dlg.show(); q.requestFocus();
    }
    TextView toolPill(String s,final Runnable r){
        TextView t=pill(s);
        t.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ r.run(); }});
        return t; }

    ChartView.Listener makeChartListener(final int idx){
        return new ChartView.Listener(){
            public void onCrosshair(Candle c){ if(idx==activePane)showOhlc(c); }
            public void onMenu(){ if(idx==activePane)chartMenuSheet(); }
            public void onSelect(){ if(idx!=activePane)selectPane(idx); }
            public void onDrawingsChanged(){ if(idx==activePane)saveDrawings(); }
        };
    }
    void selectPane(int idx){
        activePane=idx; chart=paneCharts[idx];
        symbol=paneSym[idx]; tf=paneTf[idx]; chart.tf=tf;
        title.setText(Symbols.display(symbol)+" ⌕");
        subtitle.setText(Symbols.nameOf(symbol));
        refreshPills(); updatePaneHeads(); updateAlertLines();
        String key=symbol+"_"+tf.name();
        if(chart.dataSize()>0){
            if(!key.equals(drawKey)){ drawKey=key;
                chart.restoreDrawings(getSharedPreferences("ob",MODE_PRIVATE)
                    .getString("draw_"+key,"")); }
            Candle last=chart.barAt(chart.dataSize()-1);
            Candle prev=chart.barAt(chart.dataSize()-2);
            double base=prev!=null?prev.close:last.close;
            price.setText(fmt(last.close)+(Symbols.isEgx(symbol)?" EGP":""));
            double ch=base==0?0:(last.close-base)/base*100;
            change.setText(String.format(Locale.US,"%+.2f  (%+.2f%%)",last.close-base,ch));
            change.setTextColor(ch<0?DOWN:UP);
            showOhlc(last); updateLegend();
            if(panelOpen)refreshSidePanel();
        } else load();
    }
    void updatePaneHeads(){
        for(int i=0;i<4;i++)if(paneHeads[i]!=null){
            paneHeads[i].setText(Symbols.display(paneSym[i])+" · "+paneTf[i].label
                +(i==activePane?"  ●":""));
            paneHeads[i].setBackgroundColor(i==activePane?ACCENT:CHIP);
            paneHeads[i].setTextColor(i==activePane?Color.WHITE:TEXT);
        }
    }
    LinearLayout paneWrap(final int idx){
        LinearLayout w=vbox();
        TextView head=tv("",12,TEXT,true);
        head.setPadding(dpi(10),dpi(5),dpi(10),dpi(5));
        head.setVisibility(layoutMode>1?View.VISIBLE:View.GONE);
        head.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ if(idx!=activePane)selectPane(idx);
                else symbolSheet(); }});
        paneHeads[idx]=head;
        w.addView(head);
        ViewGroup parent=(ViewGroup)paneCharts[idx].getParent();
        if(parent!=null)parent.removeView(paneCharts[idx]);
        w.addView(paneCharts[idx],lp(MP,0,1));
        return w;
    }
    void rebuildGrid(){
        if(chartGrid==null)return;
        chartGrid.removeAllViews();
        if(layoutMode==1){
            chartGrid.setOrientation(LinearLayout.VERTICAL);
            chartGrid.addView(paneWrap(0),lp(MP,0,1));
        } else if(layoutMode==2){
            boolean land=isLandscape();
            chartGrid.setOrientation(land?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
            chartGrid.addView(paneWrap(0),land?lp(0,MP,1):lp(MP,0,1));
            chartGrid.addView(paneWrap(1),land?lp(0,MP,1):lp(MP,0,1));
        } else {
            chartGrid.setOrientation(LinearLayout.VERTICAL);
            for(int r=0;r<2;r++){
                LinearLayout row=hbox();
                row.addView(paneWrap(r*2),lp(0,MP,1));
                row.addView(paneWrap(r*2+1),lp(0,MP,1));
                chartGrid.addView(row,lp(MP,0,1));
            }
        }
        updatePaneHeads();
        for(int i=1;i<layoutMode;i++)
            if(paneCharts[i].dataSize()==0)loadPane(i);
    }
    void loadPane(final int idx){
        final String sym=paneSym[idx]; final YahooClient.TF t=paneTf[idx];
        pool.execute(new Runnable(){public void run(){
            try{ final YahooClient.Result r=YahooClient.fetch(sym,t);
                ui.post(new Runnable(){public void run(){
                    paneCharts[idx].tf=t;
                    paneCharts[idx].symbolLabel=Symbols.display(sym);
                    paneCharts[idx].setData(r.candles);
                    updatePaneHeads(); }});
            }catch(Exception e){
                ui.post(new Runnable(){public void run(){
                    Toast.makeText(MainActivity.this,
                        Symbols.display(sym)+": "+e.getMessage(),
                        Toast.LENGTH_SHORT).show(); }});
            }
        }});
    }
    void layoutSheet(){
        showSheet(L("تخطيط الشارتات","Chart Layout"));
        int[] modes={1,2,4};
        String[] labels={L("شارت واحد","Single chart"),
            L("شارتين","2 charts"),L("٤ شارتات (٢×٢)","4 charts (2×2)")};
        String[] icons={"▭","▦","⊞"};
        for(int i=0;i<modes.length;i++){
            final int m=modes[i];
            sheetItem(icons[i],labels[i],null,layoutMode==m,new Runnable(){
                public void run(){ layoutMode=m; hideSheet(); rebuildGrid();
                    if(m>1)Toast.makeText(MainActivity.this,
                        L("اضغط على أي شارت لتفعيله وتغيير رمزه/فريمه",
                          "Tap a pane to select it, then change symbol/timeframe"),
                        Toast.LENGTH_LONG).show(); }});
        }
    }
    // TradingView left vertical drawing toolbar (grouped icon rail)
    LinearLayout buildDrawTools(){
        LinearLayout bar=vbox(); bar.setBackgroundColor(PANEL);
        bar.setPadding(dpi(2),dpi(4),dpi(2),dpi(4));
        String[][] tools={{"✛","CURSOR"},{"↗","TREND"},{"─","HLINE"},
            {"Fib","FIB"},{"▭","RECT"},{"T","TEXT"},{"📏","MEASURE"},
            {"🧲","MAGNET"},{"🔒","LOCK"},{"👁","HIDE"},{"🗑","CLEAR"}};
        int[] sepAfter={0,6,7,9};
        for(int i=0;i<tools.length;i++){
            final String[] t=tools[i];
            TextView b=tv(t[0],t[0].length()>1&&t[0].length()<4?11:16,TEXT,true);
            b.setGravity(Gravity.CENTER);
            b.setMinWidth(dpi(42)); b.setMinHeight(dpi(42));
            b.setPadding(dpi(1),dpi(5),dpi(1),dpi(5));
            b.setOnClickListener(new View.OnClickListener(){
                public void onClick(View v){ setDrawTool(t[1]); }});
            railBtns.put(t[1],b);
            bar.addView(b);
            for(int sa:sepAfter)if(sa==i){
                View sep=new View(this); sep.setBackgroundColor(DIVIDER);
                LinearLayout.LayoutParams sp=new LinearLayout.LayoutParams(dpi(28),Math.max(1,dpi(1)));
                sp.gravity=Gravity.CENTER_HORIZONTAL;
                sp.setMargins(0,dpi(4),0,dpi(4)); sep.setLayoutParams(sp);
                bar.addView(sep);
            }
        }
        refreshRail();
        return bar;
    }
    void refreshRail(){
        for(Map.Entry<String,TextView> e:railBtns.entrySet()){
            String k=e.getKey(); boolean on=false;
            if(k.equals(activeTool))on=true;
            if(k.equals("MAGNET")&&chart!=null&&chart.magnet)on=true;
            if(k.equals("LOCK")&&chart!=null&&chart.drawingsLocked)on=true;
            if(k.equals("HIDE")&&chart!=null&&chart.drawingsHidden)on=true;
            e.getValue().setBackground(on?round(ACCENT,9):null);
            e.getValue().setTextColor(on?Color.WHITE:TEXT);
        }
    }
    void setDrawTool(String tool){
        if(tool.equals("CLEAR")){ chart.clearDrawings();
            chart.drawMode=ChartView.DrawMode.NONE; activeTool="CURSOR";
            chart.invalidate(); refreshRail(); return; }
        if(tool.equals("MAGNET")){ chart.magnet=!chart.magnet; refreshRail();
            Toast.makeText(this,L(chart.magnet?"المغناطيس شغال 🧲":"المغناطيس مقفول",
                chart.magnet?"Magnet on":"Magnet off"),Toast.LENGTH_SHORT).show(); return; }
        if(tool.equals("LOCK")){ chart.drawingsLocked=!chart.drawingsLocked; refreshRail();
            Toast.makeText(this,L(chart.drawingsLocked?"الرسومات مقفولة 🔒":"الرسومات مفتوحة",
                chart.drawingsLocked?"Drawings locked":"Drawings unlocked"),
                Toast.LENGTH_SHORT).show(); return; }
        if(tool.equals("HIDE")){ chart.drawingsHidden=!chart.drawingsHidden;
            chart.invalidate(); refreshRail(); return; }
        if(tool.equals("CURSOR")){ chart.drawMode=ChartView.DrawMode.NONE;
            activeTool="CURSOR"; chart.invalidate(); refreshRail(); return; }
        if(tool.equals("TEXT")){ activeTool="TEXT"; refreshRail();
            promptTextLabel(); return; }
        activeTool=tool;
        chart.drawMode=ChartView.DrawMode.valueOf(tool);
        chart.invalidate(); refreshRail();
        Toast.makeText(this,L("اضغط على الشارت للرسم","Tap the chart to draw"),
            Toast.LENGTH_SHORT).show();
    }
    void promptTextLabel(){
        final EditText input=new EditText(this);
        input.setHint(L("اكتب النص…","Type label…"));
        input.setTextColor(TEXT); input.setHintTextColor(MUTED);
        new AlertDialog.Builder(this)
            .setTitle(L("نص على الشارت","Text label"))
            .setView(input)
            .setPositiveButton(L("وضع","Place"),new DialogInterface.OnClickListener(){
                public void onClick(DialogInterface d,int w){
                    String v=input.getText().toString().trim();
                    chart.pendingText=v.length()>0?v:"Text";
                    chart.drawMode=ChartView.DrawMode.TEXT; chart.invalidate();
                    Toast.makeText(MainActivity.this,
                        L("اضغط مكان النص","Tap where to place it"),
                        Toast.LENGTH_SHORT).show(); }})
            .setNegativeButton(L("إلغاء","Cancel"),null).show();
    }
    // TradingView bottom range shortcuts + Cairo clock / bar countdown
    LinearLayout buildRangeRow(){
        LinearLayout row=hbox(); row.setBackgroundColor(PANEL);
        row.setPadding(dpi(6),dpi(3),dpi(8),dpi(3));
        LinearLayout pills=hbox();
        String[] labels={"1D","5D","1M","3M","6M","YTD","1Y","5Y",L("الكل","All")};
        for(final String lab:labels){
            TextView p=pill(lab); p.setTextSize(12);
            p.setPadding(dpi(10),dpi(5),dpi(10),dpi(5));
            p.setOnClickListener(new View.OnClickListener(){
                public void onClick(View v){ applyRangePreset(lab); }});
            pills.addView(p);
        }
        TextView scaleBtn=pill(L("المقياس","Scale")); scaleBtn.setTextSize(12);
        scaleBtn.setPadding(dpi(10),dpi(5),dpi(10),dpi(5));
        scaleBtn.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ scaleSheet(); }});
        pills.addView(scaleBtn);
        row.addView(hscroll(pills),lp(0,WC,1));
        clockTv=tv("",11,MUTED,true); clockTv.setSingleLine(true);
        clockTv.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
        row.addView(clockTv);
        return row;
    }
    void applyRangePreset(String lab){
        YahooClient.TF want=tf; int visible=-1;
        java.util.Calendar now=java.util.Calendar.getInstance(
            java.util.TimeZone.getTimeZone("Africa/Cairo"));
        if(lab.equals("1D")){ want=YahooClient.TF.M5; visible=80; }
        else if(lab.equals("5D")){ want=YahooClient.TF.M15; visible=95; }
        else if(lab.equals("1M")){ want=YahooClient.TF.D1; visible=23; }
        else if(lab.equals("3M")){ want=YahooClient.TF.D1; visible=66; }
        else if(lab.equals("6M")){ want=YahooClient.TF.D1; visible=132; }
        else if(lab.equals("YTD")){ want=YahooClient.TF.D1;
            visible=Math.max(10,(int)(now.get(java.util.Calendar.DAY_OF_YEAR)*5.0/7)); }
        else if(lab.equals("1Y")){ want=YahooClient.TF.D1; visible=252; }
        else if(lab.equals("5Y")){ want=YahooClient.TF.W1; visible=260; }
        else { want=YahooClient.TF.MO1; visible=600; }
        if(want!=tf){ tf=want; chart.tf=want; paneTf[activePane]=want;
            pendingVisible=visible; refreshPills(); updateLegend(); load(); }
        else chart.setVisibleCount(visible);
    }
    void applyRange(int days){ // legacy helper (kept for compatibility)
        if(days<0){ chart.setVisibleCount(chart.dataSize()); return; }
        chart.setVisibleCount(Math.max(15,days));
    }
    void scaleSheet(){
        showSheet(L("مقياس السعر","Price Scale"));
        String[] labels={L("خطي","Linear"),L("لوغاريتمي","Logarithmic"),
            L("نسبة مئوية","Percent")};
        for(int i=0;i<3;i++){ final int m=i;
            sheetItem(null,labels[i],null,chart.scaleMode==m,new Runnable(){
                public void run(){ chart.scaleMode=m; chart.invalidate(); hideSheet(); }});
        }
    }
    // ---- compare overlay ----
    void compareSheet(){
        showSheet(L("مقارنة مع رمز","Compare Symbol"));
        if(compareSym!=null)
            sheetItem("✕",L("إزالة المقارنة","Remove compare")+" ("+
                Symbols.display(compareSym)+")",null,false,new Runnable(){
                public void run(){ compareSym=null; chart.clearCompare(); hideSheet(); }});
        LinkedHashSet<String> opts=new LinkedHashSet<String>();
        opts.addAll(watch); opts.addAll(recent);
        opts.remove(symbol);
        if(opts.isEmpty())
            sheetItem(null,L("أضف رموزًا للمفضلة أولًا","Add symbols to watchlist first"),
                null,false,new Runnable(){public void run(){ hideSheet();
                    showScreen(SCR_MARKETS); }});
        for(final String s:opts)
            sheetItem("＋",Symbols.display(s),Symbols.nameOf(s),
                s.equals(compareSym),new Runnable(){
                public void run(){ compareSym=s; hideSheet(); fetchCompare(); }});
    }
    void fetchCompare(){
        if(compareSym==null)return;
        final String cs=compareSym; final YahooClient.TF t=tf;
        final ChartView target=chart;
        pool.execute(new Runnable(){public void run(){
            try{ final YahooClient.Result r=YahooClient.fetch(cs,t);
                ui.post(new Runnable(){public void run(){
                    target.setCompare(r.candles,Symbols.display(cs)); }});
            }catch(final Exception e){
                ui.post(new Runnable(){public void run(){
                    Toast.makeText(MainActivity.this,
                        L("تعذّرت المقارنة: ","Compare failed: ")+e.getMessage(),
                        Toast.LENGTH_SHORT).show(); }});
            }
        }});
    }
    // ---- bar replay ----
    LinearLayout buildReplayBar(){
        replayBar=hbox(); replayBar.setVisibility(View.GONE);
        replayBar.setBackground(round(0x33F7A600,10));
        replayBar.setPadding(dpi(8),dpi(4),dpi(8),dpi(4));
        LinearLayout.LayoutParams rp=lp(MP,WC,0);
        rp.setMargins(dpi(10),dpi(2),dpi(10),dpi(4));
        replayBar.setLayoutParams(rp);
        replayBar.addView(replayBtn("⏮",new Runnable(){
            public void run(){ stepReplay(-10); }}));
        replayBar.addView(replayBtn("◀",new Runnable(){
            public void run(){ stepReplay(-1); }}));
        replayPlayBtn=replayBtn("▶",new Runnable(){
            public void run(){ toggleReplayPlay(); }});
        replayBar.addView(replayPlayBtn);
        replayBar.addView(replayBtn("▶|",new Runnable(){
            public void run(){ stepReplay(1); }}));
        replayBar.addView(replayBtn("⏭",new Runnable(){
            public void run(){ stepReplay(10); }}));
        replayLabel=tv("",12,TEXT,true);
        replayLabel.setGravity(Gravity.CENTER);
        replayBar.addView(replayLabel,lp(0,WC,1));
        replayBar.addView(replayBtn("✕",new Runnable(){
            public void run(){ exitReplayUi(); }}));
        return replayBar;
    }
    TextView replayBtn(String s,final Runnable r){
        TextView t=tv(s,16,TEXT,true); t.setGravity(Gravity.CENTER);
        t.setMinWidth(dpi(42)); t.setMinHeight(dpi(40)); ripple(t);
        t.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ r.run(); }});
        return t; }
    void toggleReplay(){
        if(chart.replayOn()){ exitReplayUi(); return; }
        if(chart.dataSize()<5){
            Toast.makeText(this,L("استنى تحميل البيانات","Wait for data to load"),
                Toast.LENGTH_SHORT).show(); return; }
        int start=chart.dataSize()>120?chart.dataSize()-90:chart.dataSize()/2;
        chart.setReplay(start);
        replayBar.setVisibility(View.VISIBLE);
        updateReplayLabel();
        Toast.makeText(this,L("وضع الإعادة: قدّم/رجّع بالأسهم أو شغّل ▶",
            "Replay: step with arrows or press play"),Toast.LENGTH_LONG).show();
    }
    void stepReplay(int d){
        if(!chart.replayOn())return;
        chart.setReplay(chart.replayIdx+d);
        updateReplayLabel();
    }
    void toggleReplayPlay(){
        replayPlaying=!replayPlaying;
        replayPlayBtn.setText(replayPlaying?"⏸":"▶");
        if(replayTick!=null)ui.removeCallbacks(replayTick);
        if(replayPlaying){
            replayTick=new Runnable(){public void run(){
                if(!replayPlaying||!chart.replayOn())return;
                if(chart.replayIdx>=chart.dataSize()-1){
                    replayPlaying=false; replayPlayBtn.setText("▶"); return; }
                stepReplay(1);
                ui.postDelayed(this,700); }};
            ui.postDelayed(replayTick,700);
        }
    }
    void exitReplayUi(){
        replayPlaying=false;
        if(replayTick!=null)ui.removeCallbacks(replayTick);
        if(replayPlayBtn!=null)replayPlayBtn.setText("▶");
        chart.exitReplay();
        if(replayBar!=null)replayBar.setVisibility(View.GONE);
    }
    void updateReplayLabel(){
        Candle c=chart.barAt(chart.replayIdx);
        if(c==null)return;
        showOhlc(c);
        replayLabel.setText((chart.replayIdx+1)+"/"+chart.dataSize()
            +"  "+fmt(c.close));
    }
    // ---- TradingView right watchlist panel + details card ----
    LinearLayout buildSidePanel(){
        LinearLayout panel=vbox(); panel.setBackgroundColor(PANEL);
        panel.setLayoutDirection(ar?View.LAYOUT_DIRECTION_RTL:View.LAYOUT_DIRECTION_LTR);
        LinearLayout head=hbox(); head.setPadding(dpi(12),dpi(8),dpi(6),dpi(4));
        head.addView(tv(L("قائمة المراقبة","Watchlist")+" ▾",15,TEXT,true),lp(0,WC,1));
        head.addView(iconBtn("＋",new Runnable(){public void run(){ symbolSearchDialog(); }}));
        head.addView(iconBtn("⟳",new Runnable(){public void run(){ refreshQuotes(); }}));
        head.addView(iconBtn("✕",new Runnable(){public void run(){
            if(panelOpen)togglePanel(); }}));
        panel.addView(head);
        LinearLayout cols=hbox(); cols.setPadding(dpi(12),dpi(2),dpi(12),dpi(4));
        cols.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
        TextView c1=tv(L("الرمز","Symbol"),10,MUTED,true);
        cols.addView(c1,lp(0,WC,1.5f));
        TextView c2=tv(L("آخر","Last"),10,MUTED,true); c2.setGravity(Gravity.END);
        cols.addView(c2,lp(0,WC,1));
        TextView c3=tv(L("التغير","Chg"),10,MUTED,true); c3.setGravity(Gravity.END);
        cols.addView(c3,lp(0,WC,1));
        TextView c4=tv("Chg%",10,MUTED,true); c4.setGravity(Gravity.END);
        cols.addView(c4,lp(0,WC,1));
        panel.addView(cols);
        panel.addView(divider());
        ScrollView sv=new ScrollView(this);
        sideList=vbox(); sv.addView(sideList);
        panel.addView(sv,lp(MP,0,1));
        panel.addView(divider());
        sideDetails=vbox(); sideDetails.setPadding(dpi(12),dpi(8),dpi(12),dpi(10));
        panel.addView(sideDetails);
        return panel;
    }
    void refreshSidePanel(){
        if(sideList==null)return;
        sideList.removeAllViews();
        LinkedHashSet<String> all=new LinkedHashSet<String>();
        all.addAll(sortedWatch()); all.addAll(recent);
        String[] order={"EGX","US","CRYPTO","INDEX","FX","OTHER"};
        for(String m:order){
            List<String> rows=new ArrayList<String>();
            for(String s:all){
                Symbols.Sym sym=Symbols.get(s);
                String sm=sym!=null?sym.market:"OTHER";
                if(sm.equals(m))rows.add(s);
            }
            if(rows.isEmpty())continue;
            TextView h=tv(m.equals("OTHER")?L("أخرى","Other"):marketLabel(m),11,MUTED,true);
            h.setBackgroundColor(CHIP);
            h.setPadding(dpi(12),dpi(5),dpi(12),dpi(5));
            sideList.addView(h);
            for(String s:rows)sideList.addView(sideRow(s));
        }
        if(all.isEmpty())
            sideList.addView(emptyState("★",L("القائمة فاضية","Watchlist is empty"),
                L("اضغط ＋ لإضافة رمز","Tap ＋ to add a symbol")));
        // details card under the watchlist
        if(sideDetails!=null){
            sideDetails.removeAllViews();
            Symbols.Sym sym=Symbols.get(symbol);
            sideDetails.addView(tv(Symbols.display(symbol)+"  ·  "+Symbols.nameOf(symbol),
                13,TEXT,true));
            if(sym!=null)sideDetails.addView(tv(sym.market+
                (sym.isin!=null&&sym.isin.length()>0?"  ·  ISIN "+sym.isin:"")+
                (sym.intraday?"  ·  ⏱":""),10,MUTED,false));
            LinearLayout pr=hbox();
            pr.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
            pr.addView(tv(price!=null?price.getText().toString():"—",22,TEXT,true));
            TextView ch=tv(change!=null?change.getText().toString():"",12,
                change!=null?change.getCurrentTextColor():MUTED,true);
            ch.setPadding(dpi(8),0,dpi(8),0); pr.addView(ch);
            sideDetails.addView(pr);
            TextView st=tv(stats!=null?stats.getText().toString():"",11,MUTED,false);
            sideDetails.addView(st);
            LinearLayout acts=hbox(); acts.setPadding(0,dpi(6),0,0);
            TextView fav=toolPill(watch.contains(symbol)?"★ "+L("في المفضلة","Watching")
                :"☆ "+L("أضف للمفضلة","Add to Watchlist"),new Runnable(){
                public void run(){ toggleFav(symbol); refreshSidePanel(); }});
            acts.addView(fav);
            acts.addView(toolPill("🔔 "+L("تنبيه","Alert"),new Runnable(){
                public void run(){ showScreen(SCR_ALERTS); }}));
            sideDetails.addView(acts);
        }
    }
    View infoRow(String k,String v){
        LinearLayout row=vbox(); row.setPadding(dpi(12),dpi(6),dpi(12),dpi(6));
        row.addView(tv(k,11,MUTED,true));
        TextView val=tv(v,14,TEXT,false); row.addView(val);
        LinearLayout wrap=vbox(); wrap.addView(row); wrap.addView(divider());
        return wrap;
    }
    View sideRow(final String s){
        LinearLayout row=hbox(); row.setPadding(dpi(12),dpi(6),dpi(12),dpi(6));
        row.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
        row.setMinimumHeight(dpi(44));
        if(s.equals(symbol))row.setBackground(round(CHIP,8));
        LinearLayout left=vbox();
        left.addView(tv(Symbols.display(s),13,TEXT,true));
        TextView nm=tv(Symbols.nameOf(s),9,MUTED,false);
        nm.setSingleLine(true); nm.setEllipsize(TextUtils.TruncateAt.END);
        left.addView(nm);
        row.addView(left,lp(0,WC,1.5f));
        double[] q=quotes.get(s);
        TextView last=tv(q==null?"—":fmt(q[0]),12,TEXT,true);
        last.setGravity(Gravity.END); row.addView(last,lp(0,WC,1));
        double chgAbs=q==null?0:q[0]-q[0]/(1+q[1]/100.0);
        TextView chg=tv(q==null?"—":String.format(Locale.US,"%+.2f",chgAbs),12,
            q!=null&&q[1]<0?DOWN:UP,false);
        chg.setGravity(Gravity.END); row.addView(chg,lp(0,WC,1));
        TextView pct=tv(q==null?"—":String.format(Locale.US,"%+.2f%%",q[1]),12,
            q!=null&&q[1]<0?DOWN:UP,true);
        pct.setGravity(Gravity.END); row.addView(pct,lp(0,WC,1));
        ripple(row);
        row.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ select(s);
                if(!isLandscape()&&panelOpen)togglePanel(); }});
        LinearLayout wrap=vbox(); wrap.addView(row); wrap.addView(divider());
        return wrap;
    }
    void saveDrawings(){
        getSharedPreferences("ob",MODE_PRIVATE).edit()
            .putString("draw_"+symbol+"_"+tf.name(),chart.serializeDrawings()).apply();
    }
    void updateAlertLines(){ updateAlertLines(chart,symbol); }
    void updateAlertLines(ChartView target,String sym){
        if(target==null)return;
        target.alertLines.clear();
        for(String[] f:alerts())if(f[0].equals(sym)){
            try{ target.alertLines.add(Double.parseDouble(f[2])); }
            catch(Exception ignored){} }
        target.invalidate();
    }
    void refreshPills(){
        if(tfBtn!=null)tfBtn.setText(tf.label+" ▾\n"+L("الفريم","Interval"));
        updateLegend();
    }

    // ---- chart menus ----
    void symbolSheet(){
        showSheet(Symbols.display(symbol)+" · "+Symbols.nameOf(symbol));
        final boolean fav=watch.contains(symbol);
        sheetItem(fav?"★":"☆",fav?L("إزالة من المفضلة","Remove from Watchlist")
            :L("إضافة للمفضلة","Add to Watchlist"),null,false,new Runnable(){
            public void run(){ toggleFav(symbol); hideSheet(); }});
        sheetItem("🔔",L("تنبيه سعر","Price Alert"),null,false,new Runnable(){
            public void run(){ hideSheet(); showScreen(SCR_ALERTS); }});
        sheetItem("ℹ️",L("معلومات السهم","Symbol Info"),null,false,new Runnable(){
            public void run(){ symbolInfoSheet(); }});
        sheetItem("⌕",L("تغيير السهم","Change Symbol"),null,false,new Runnable(){
            public void run(){ hideSheet(); symbolSearchDialog(); }});
    }
    void symbolInfoSheet(){
        Symbols.Sym s=Symbols.get(symbol);
        showSheet(Symbols.display(symbol));
        sheetItem(null,L("الاسم","Name"),Symbols.nameOf(symbol),false,new Runnable(){
            public void run(){} });
        if(s!=null){
            sheetItem(null,L("السوق","Market"),s.market,false,new Runnable(){public void run(){}});
            if(s.isin!=null&&s.isin.length()>0)
                sheetItem(null,"ISIN",s.isin,false,new Runnable(){public void run(){}});
            sheetItem(null,L("بيانات لحظية","Intraday"),
                s.intraday?L("متاحة ⏱","Available ⏱"):L("غير متاحة","Unavailable"),
                false,new Runnable(){public void run(){}});
        }
        double[] q=quotes.get(symbol);
        if(q!=null)sheetItem(null,L("آخر سعر","Last"),fmt(q[0])+
            String.format(Locale.US,"  (%+.2f%%)",q[1]),false,new Runnable(){public void run(){}});
        sheetItem(null,stats.getText().toString(),null,false,new Runnable(){public void run(){}});
    }
    void overflowSheet(){
        showSheet(L("خيارات","Options"));
        sheetItem("⟳",L("تحديث","Refresh"),null,false,new Runnable(){
            public void run(){ hideSheet(); load(); refreshQuotes(); }});
        sheetItem("★",watch.contains(symbol)?L("إزالة من المفضلة","Remove from Watchlist")
            :L("إضافة للمفضلة","Add to Watchlist"),null,false,new Runnable(){
            public void run(){ toggleFav(symbol); hideSheet(); }});
        sheetItem("🔔",L("تنبيه سعر","Price Alert"),null,false,new Runnable(){
            public void run(){ hideSheet(); showScreen(SCR_ALERTS); }});
        sheetItem("⛶",L("إعادة ضبط الشارت","Reset Chart View"),null,false,new Runnable(){
            public void run(){ chart.resetView(); hideSheet(); }});
        sheetItem("▦",L("تخطيط الشارتات","Chart Layout"),
            layoutMode==1?"1":layoutMode==2?"2":"4",false,new Runnable(){
            public void run(){ layoutSheet(); }});
        sheetItem("＋",L("مقارنة رمز","Compare Symbol"),
            compareSym==null?null:Symbols.display(compareSym),false,new Runnable(){
            public void run(){ compareSheet(); }});
        sheetItem("▶",L("إعادة تشغيل الشارت","Bar Replay"),null,false,new Runnable(){
            public void run(){ hideSheet(); toggleReplay(); }});
        sheetItem("⚙️",L("الإعدادات","Settings"),null,false,new Runnable(){
            public void run(){ hideSheet(); showScreen(SCR_SETTINGS); }});
    }
    void chartMenuSheet(){
        showSheet(Symbols.display(symbol)+" · "+tf.label);
        sheetItem("ƒx",L("المؤشرات","Indicators"),null,false,new Runnable(){
            public void run(){ indicatorSheet(); }});
        sheetItem("🕯",L("نوع الشارت","Chart Type"),null,false,new Runnable(){
            public void run(){ chartTypeSheet(); }});
        sheetItem("✏️",L("أدوات الرسم","Drawing"),null,false,new Runnable(){
            public void run(){ drawingSheet(); }});
        sheetItem("📏",L("مسطرة قياس","Measure"),null,false,new Runnable(){
            public void run(){ hideSheet(); setDrawTool("MEASURE"); }});
        sheetItem("＋",L("مقارنة رمز","Compare Symbol"),null,false,new Runnable(){
            public void run(){ compareSheet(); }});
        sheetItem("🔔",L("تنبيه عند السعر الحالي","Alert at Current Price"),null,false,
            new Runnable(){public void run(){ hideSheet(); showScreen(SCR_ALERTS); }});
        sheetItem("⛶",L("إعادة ضبط العرض","Reset View"),null,false,new Runnable(){
            public void run(){ chart.resetView(); hideSheet(); }});
    }
    void chartTypeSheet(){
        showSheet(L("نوع الشارت","Chart Type"));
        String[][] types={{"🕯",L("شموع يابانية","Candles"),"CANDLES"},
            {"🕯",L("هيكين آشي","Heikin Ashi"),"HEIKIN"},
            {"▯",L("شموع مفرغة","Hollow Candles"),"HOLLOW"},
            {"╱",L("خط","Line"),"LINE"},{"◣",L("مساحة","Area"),"AREA"},
            {"⊢",L("أعمدة OHLC","OHLC Bars"),"BARS"},
            {"⌁",L("خط الأساس","Baseline"),"BASELINE"}};
        for(final String[] t:types){
            final ChartView.Type ty=ChartView.Type.valueOf(t[2]);
            sheetItem(t[0],t[1],null,chart.type==ty,new Runnable(){
                public void run(){ chart.type=ty; chart.invalidate(); hideSheet(); }});
        }
    }
    boolean getInd(String k){
        if(k.equals("SMA"))return chart.showSMA;
        if(k.equals("EMA"))return chart.showEMA;
        if(k.equals("BB"))return chart.showBB;
        if(k.equals("VWAP"))return chart.showVWAP;
        if(k.equals("ICHI"))return chart.showIchi;
        if(k.equals("RSI"))return chart.showRSI;
        if(k.equals("MACD"))return chart.showMACD;
        if(k.equals("STOCH"))return chart.showStoch;
        if(k.equals("ATR"))return chart.showATR;
        if(k.equals("VOL"))return chart.showVol;
        if(k.equals("ALERTS"))return chart.showAlerts;
        return false;
    }
    void setInd(String k,boolean v){
        if(k.equals("SMA"))chart.showSMA=v;
        else if(k.equals("EMA"))chart.showEMA=v;
        else if(k.equals("BB"))chart.showBB=v;
        else if(k.equals("VWAP"))chart.showVWAP=v;
        else if(k.equals("ICHI"))chart.showIchi=v;
        else if(k.equals("RSI"))chart.showRSI=v;
        else if(k.equals("MACD"))chart.showMACD=v;
        else if(k.equals("STOCH"))chart.showStoch=v;
        else if(k.equals("ATR"))chart.showATR=v;
        else if(k.equals("VOL"))chart.showVol=v;
        else if(k.equals("ALERTS"))chart.showAlerts=v;
        chart.invalidate(); updateLegend();
    }
    // TradingView indicators dialog: search + grouped toggles
    void indicatorSheet(){
        final Dialog dlg=new Dialog(this);
        LinearLayout box=vbox(); box.setBackground(round(PANEL,16));
        box.setPadding(dpi(14),dpi(14),dpi(14),dpi(10));
        box.setLayoutDirection(ar?View.LAYOUT_DIRECTION_RTL:View.LAYOUT_DIRECTION_LTR);
        LinearLayout head=hbox();
        head.addView(tv("ƒx "+L("المؤشرات","Indicators"),17,TEXT,true),lp(0,WC,1));
        head.addView(iconBtn("✕",new Runnable(){public void run(){ dlg.dismiss(); }}));
        box.addView(head);
        box.addView(spacer(6));
        final EditText q=new EditText(this);
        q.setHint(L("ابحث عن مؤشر… RSI / VWAP","Search indicators…"));
        q.setTextColor(TEXT); q.setHintTextColor(MUTED); q.setSingleLine(true);
        q.setBackground(round(CHIP,10)); q.setPadding(dpi(12),dpi(10),dpi(12),dpi(10));
        box.addView(q);
        final String[][] defs={
            {"MA","SMA 20 / 50 / 200","SMA"},{"MA","EMA 9 / 21","EMA"},
            {"MA","Bollinger Bands","BB"},{"MA","VWAP","VWAP"},
            {"MA","Ichimoku Cloud","ICHI"},
            {"OSC","RSI 14","RSI"},{"OSC","MACD","MACD"},
            {"OSC","Stochastic 14,3,3","STOCH"},{"OSC","ATR 14","ATR"},
            {"VOLG",L("حجم التداول","Volume"),"VOL"},
            {"OTHER",L("خطوط التنبيهات","Alert Lines"),"ALERTS"}};
        final LinearLayout list=vbox();
        ScrollView sv=new ScrollView(this); sv.addView(list);
        box.addView(sv,new LinearLayout.LayoutParams(MP,dpi(380)));
        final Runnable[] rebuild=new Runnable[1];
        rebuild[0]=new Runnable(){public void run(){
            list.removeAllViews();
            String query=q.getText().toString().trim().toLowerCase(Locale.US);
            String[][] groups={{"MA",L("متوسطات","Moving Averages")},
                {"OSC",L("مذبذبات","Oscillators")},{"VOLG",L("حجم","Volume")},
                {"OTHER",L("أخرى","Other")}};
            for(String[] g:groups){
                boolean headAdded=false;
                for(final String[] d:defs){
                    if(!d[0].equals(g[0]))continue;
                    if(query.length()>0&&!d[1].toLowerCase(Locale.US).contains(query)
                        &&!g[1].toLowerCase(Locale.US).contains(query))continue;
                    if(!headAdded){ list.addView(sectionHead(g[1])); headAdded=true; }
                    LinearLayout row=hbox();
                    row.setPadding(dpi(10),dpi(2),dpi(10),dpi(2));
                    row.setMinimumHeight(dpi(50));
                    row.addView(tv(d[1],15,TEXT,false),lp(0,WC,1));
                    Switch sw=new Switch(MainActivity.this);
                    sw.setChecked(getInd(d[2]));
                    sw.setOnCheckedChangeListener(new CompoundButton.OnCheckedChangeListener(){
                        public void onCheckedChanged(CompoundButton b,boolean c){
                            setInd(d[2],c); }});
                    row.addView(sw); list.addView(row); list.addView(divider());
                }
            }
            if(list.getChildCount()==0)
                list.addView(emptyState("ƒx",L("لا نتائج","No results"),
                    L("جرّب اسمًا آخر","Try another name")));
        }};
        q.addTextChangedListener(new TextWatcher(){
            public void afterTextChanged(Editable e){ rebuild[0].run(); }
            public void beforeTextChanged(CharSequence s,int a,int b,int c){}
            public void onTextChanged(CharSequence s,int a,int b,int c){} });
        rebuild[0].run();
        dlg.setContentView(box);
        if(dlg.getWindow()!=null){
            dlg.getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(0));
            dlg.getWindow().setLayout(
                (int)(getResources().getDisplayMetrics().widthPixels*0.94),WC);
        }
        dlg.show();
    }
    void drawingSheet(){
        showSheet(L("أدوات الرسم","Drawing Tools"));
        sheetItem("↗",L("خط اتجاه","Trendline"),null,
            chart.drawMode==ChartView.DrawMode.TREND,new Runnable(){
            public void run(){ chart.drawMode=ChartView.DrawMode.TREND;
                chart.invalidate(); hideSheet();
                Toast.makeText(MainActivity.this,
                    L("اضغط نقطتين على الشارت","Tap two points on the chart"),
                    Toast.LENGTH_SHORT).show(); }});
        sheetItem("─",L("خط أفقي","Horizontal Line"),null,
            chart.drawMode==ChartView.DrawMode.HLINE,new Runnable(){
            public void run(){ chart.drawMode=ChartView.DrawMode.HLINE;
                chart.invalidate(); hideSheet(); }});
        sheetItem("Fib",L("فيبوناتشي","Fibonacci Retracement"),null,
            chart.drawMode==ChartView.DrawMode.FIB,new Runnable(){
            public void run(){ setDrawTool("FIB"); hideSheet(); }});
        sheetItem("▭",L("مستطيل","Rectangle"),null,
            chart.drawMode==ChartView.DrawMode.RECT,new Runnable(){
            public void run(){ setDrawTool("RECT"); hideSheet(); }});
        sheetItem("T",L("نص","Text Label"),null,
            chart.drawMode==ChartView.DrawMode.TEXT,new Runnable(){
            public void run(){ hideSheet(); promptTextLabel(); }});
        sheetItem("📏",L("مسطرة قياس","Measure"),null,
            chart.drawMode==ChartView.DrawMode.MEASURE,new Runnable(){
            public void run(){ setDrawTool("MEASURE"); hideSheet(); }});
        sheetItem("✕",L("إيقاف الرسم","Stop Drawing"),null,
            chart.drawMode==ChartView.DrawMode.NONE,new Runnable(){
            public void run(){ chart.drawMode=ChartView.DrawMode.NONE;
                chart.invalidate(); hideSheet(); }});
        sheetItem("🗑",L("مسح كل الرسومات","Clear All Drawings"),null,false,new Runnable(){
            public void run(){ chart.clearDrawings();
                chart.drawMode=ChartView.DrawMode.NONE; hideSheet(); }});
    }
    void toggleFav(String s){
        if(watch.contains(s)){ watch.remove(s);
            Toast.makeText(this,L("اتشال من المفضلة ","Removed ")+Symbols.display(s),
                Toast.LENGTH_SHORT).show(); }
        else { watch.add(s);
            Toast.makeText(this,L("اتضاف للمفضلة ★ ","Added ★ ")+Symbols.display(s),
                Toast.LENGTH_SHORT).show(); }
        savePrefs();
        if(screen==SCR_FAV)buildFavRows();
    }


    // ================= markets / favorites =================
    LinearLayout screenHead(String titleText,final Runnable menuAction){
        LinearLayout head=hbox(); head.setPadding(dpi(8),dpi(8),dpi(8),dpi(4));
        head.addView(iconBtn("☰",new Runnable(){public void run(){ showDrawer(); }}));
        head.addView(tv(titleText,19,TEXT,true),lp(0,WC,1));
        if(menuAction!=null)head.addView(iconBtn("⋮",menuAction));
        return head;
    }
    LinearLayout buildMarketsScreen(){
        LinearLayout main=vbox();
        main.addView(screenHead(L("الأسهم","Markets")+" ("+Symbols.ALL.size()+")",
            new Runnable(){public void run(){
                showSheet(L("خيارات","Options"));
                sheetItem("⟳",L("تحديث الأسعار","Refresh Prices"),null,false,new Runnable(){
                    public void run(){ hideSheet(); refreshQuotes(); }});
                sheetItem("★",L("المفضلة","Watchlist"),null,false,new Runnable(){
                    public void run(){ hideSheet(); showScreen(SCR_FAV); }});
            }}));
        searchBox=new EditText(this);
        searchBox.setHint(L("ابحث بالرمز أو الاسم… COMI / البنك التجاري / Apple",
            "Search ticker or name… COMI / Apple"));
        searchBox.setTextColor(TEXT); searchBox.setHintTextColor(MUTED);
        searchBox.setBackground(round(CHIP,12)); searchBox.setSingleLine(true);
        searchBox.setPadding(dpi(14),dpi(11),dpi(14),dpi(11));
        LinearLayout.LayoutParams sp=lp(MP,WC,0);
        sp.setMargins(dpi(12),dpi(4),dpi(12),dpi(8)); searchBox.setLayoutParams(sp);
        searchBox.addTextChangedListener(new TextWatcher(){
            public void afterTextChanged(Editable e){ buildMarketRows(); }
            public void beforeTextChanged(CharSequence s,int a,int b,int c){}
            public void onTextChanged(CharSequence s,int a,int b,int c){} });
        main.addView(searchBox);
        filterRow=hbox(); filterRow.setPadding(dpi(8),0,dpi(8),dpi(6));
        String[][] filters={{"ALL",L("الكل","All")},{"EGX",L("مصر EGX","Egypt")},
            {"US",L("أمريكا","US")},{"CRYPTO",L("كريبتو","Crypto")},
            {"INDEX",L("مؤشرات وذهب","Indices")},{"FX",L("عملات","FX")}};
        for(final String[] f:filters){ TextView p=pill(f[1]); p.setTag("flt_"+f[0]);
            p.setOnClickListener(new View.OnClickListener(){
                public void onClick(View v){ filterMarket=f[0]; buildMarketRows();
                    refreshQuotes(); }});
            filterRow.addView(p); }
        main.addView(hscroll(filterRow));
        ScrollView sv=new ScrollView(this);
        marketList=vbox(); sv.addView(marketList);
        main.addView(sv,lp(MP,0,1));
        return main;
    }
    String marketLabel(String m){
        if(m.equals("EGX"))return L("🇪🇬 البورصة المصرية","🇪🇬 Egypt EGX");
        if(m.equals("US"))return L("🇺🇸 أمريكا","🇺🇸 US");
        if(m.equals("CRYPTO"))return L("₿ كريبتو","₿ Crypto");
        if(m.equals("INDEX"))return L("📊 مؤشرات وسلع","📊 Indices & Commodities");
        if(m.equals("FX"))return L("💱 عملات","💱 FX");
        return m;
    }
    void buildMarketRows(){
        for(int i=0;i<filterRow.getChildCount();i++){ View v=filterRow.getChildAt(i);
            boolean on=("flt_"+filterMarket).equals(String.valueOf(v.getTag()));
            v.setBackground(round(on?ACCENT:CHIP,17));
            if(v instanceof TextView)((TextView)v).setTextColor(on?Color.WHITE:TEXT); }
        marketList.removeAllViews();
        List<Symbols.Sym> res=Symbols.search(searchBox.getText().toString(),filterMarket);
        TextView cnt=tv(res.size()+" "+L("رمز · ⏱ = لحظي متاح","symbols · ⏱ = intraday"),
            11,MUTED,false);
        cnt.setPadding(dpi(16),dpi(4),dpi(16),dpi(4)); marketList.addView(cnt);
        if(res.isEmpty()){
            marketList.addView(emptyState("⌕",
                L("لا نتائج","No results"),
                L("جرّب رمزًا أو اسمًا آخر","Try another ticker or name")));
        }
        String lastMarket=""; int shown=0;
        for(Symbols.Sym s:res){
            if(!s.market.equals(lastMarket)){
                lastMarket=s.market;
                TextView h=tv(marketLabel(s.market),13,ACCENT,true);
                h.setPadding(dpi(16),dpi(12),dpi(16),dpi(4));
                marketList.addView(h);
            }
            marketList.addView(symbolRow(s.yahoo,false));
            if(++shown>=300)break;
        }
        final String q=searchBox.getText().toString().trim().toUpperCase(Locale.US);
        if(q.length()>=2){
            TextView add=tv("+ "+L("إضافة يدوية: ","Add manually: ")+q,14,ACCENT,true);
            add.setPadding(dpi(16),dpi(16),dpi(16),dpi(20)); ripple(add);
            add.setOnClickListener(new View.OnClickListener(){
                public void onClick(View v){
                    showSheet(L("إضافة ","Add ")+q);
                    sheetItem("🇪🇬",q+".CA · EGX",null,false,new Runnable(){
                        public void run(){ hideSheet(); addManual(q+".CA"); }});
                    sheetItem("🌐",q+" · US/Crypto",null,false,new Runnable(){
                        public void run(){ hideSheet(); addManual(q); }});
                }});
            marketList.addView(add);
        }
    }
    void addManual(String s){
        if(!watch.contains(s))watch.add(0,s);
        savePrefs(); select(s); showScreen(SCR_CHART); refreshQuotes();
    }
    View emptyState(String icon,String head,String sub){
        LinearLayout box=vbox(); box.setGravity(Gravity.CENTER);
        box.setPadding(dpi(24),dpi(48),dpi(24),dpi(48));
        TextView ic=tv(icon,40,MUTED,false); ic.setGravity(Gravity.CENTER);
        TextView h=tv(head,16,TEXT,true); h.setGravity(Gravity.CENTER);
        TextView s=tv(sub,13,MUTED,false); s.setGravity(Gravity.CENTER);
        box.addView(ic); box.addView(spacer(8)); box.addView(h);
        box.addView(spacer(4)); box.addView(s);
        return box;
    }

    LinearLayout buildFavScreen(){
        LinearLayout main=vbox();
        main.addView(screenHead("★ "+L("المفضلة","Watchlist"),new Runnable(){
            public void run(){
                showSheet(L("فرز وخيارات","Sort & Options"));
                sheetHead(L("فرز حسب","Sort by"));
                sheetItem(null,L("الاسم","Name"),null,sortMode.equals("name"),new Runnable(){
                    public void run(){ sortMode="name"; hideSheet(); buildFavRows(); }});
                sheetItem(null,L("نسبة التغير","% Change"),null,sortMode.equals("change"),
                    new Runnable(){public void run(){ sortMode="change"; hideSheet();
                        buildFavRows(); }});
                sheetItem(null,L("السعر","Price"),null,sortMode.equals("price"),new Runnable(){
                    public void run(){ sortMode="price"; hideSheet(); buildFavRows(); }});
                sheetItem("⟳",L("تحديث الأسعار","Refresh Prices"),null,false,new Runnable(){
                    public void run(){ hideSheet(); refreshQuotes(); }});
                sheetItem("+",L("إضافة سهم","Add Symbol"),null,false,new Runnable(){
                    public void run(){ hideSheet(); showScreen(SCR_MARKETS); }});
            }}));
        ScrollView sv=new ScrollView(this);
        favList=vbox(); sv.addView(favList);
        main.addView(sv,lp(MP,0,1));
        return main;
    }
    List<String> sortedWatch(){
        List<String> l=new ArrayList<String>(watch);
        Collections.sort(l,new Comparator<String>(){public int compare(String a,String b){
            if(sortMode.equals("change")){ double[] qa=quotes.get(a),qb=quotes.get(b);
                return Double.compare(qb==null?-999:qb[1],qa==null?-999:qa[1]); }
            if(sortMode.equals("price")){ double[] qa=quotes.get(a),qb=quotes.get(b);
                return Double.compare(qb==null?-1:qb[0],qa==null?-1:qa[0]); }
            return Symbols.display(a).compareTo(Symbols.display(b)); }});
        return l;
    }
    void buildFavRows(){
        favList.removeAllViews();
        if(!recent.isEmpty()){
            favList.addView(sectionHead(L("الأخيرة","Recent")));
            LinearLayout chips=hbox(); chips.setPadding(dpi(10),0,dpi(10),dpi(6));
            for(final String s:recent){ TextView c=pill(Symbols.display(s));
                c.setOnClickListener(new View.OnClickListener(){
                    public void onClick(View v){ select(s); showScreen(SCR_CHART); }});
                chips.addView(c); }
            favList.addView(hscroll(chips));
        }
        favList.addView(sectionHead(L("المفضلة","Watchlist")+" ("+watch.size()+")"));
        if(watch.isEmpty()){
            favList.addView(emptyState("★",L("المفضلة فاضية","Watchlist is empty"),
                L("اضغط ☆ جنب أي سهم لإضافته","Tap ☆ next to any symbol to add it")));
        }
        for(String s:sortedWatch())favList.addView(symbolRow(s,true));
        TextView hint=tv(L("اضغط مطولًا للحذف","Long-press to remove")+" · "+
            (refreshSec>0?L("تحديث كل ","refresh ")+refreshSec+"s":L("بدون تحديث تلقائي","no auto-refresh")),
            11,MUTED,false);
        hint.setPadding(dpi(16),dpi(12),dpi(16),dpi(16));
        favList.addView(hint);
    }

    View symbolRow(final String s,final boolean inWatch){
        LinearLayout row=hbox();
        row.setPadding(dpi(14),dpi(8),dpi(14),dpi(8));
        row.setMinimumHeight(dpi(58));
        if(s.equals(symbol))row.setBackground(round(CHIP,12));
        final boolean fav=watch.contains(s);
        TextView star=tv(fav?"★":"☆",19,fav?GOLD:MUTED,false);
        star.setGravity(Gravity.CENTER); star.setMinWidth(dpi(44)); star.setMinHeight(dpi(44));
        ripple(star);
        star.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ toggleFav(s);
                if(screen==SCR_MARKETS)buildMarketRows(); refreshQuotes(); }});
        row.addView(star);
        LinearLayout left=vbox();
        Symbols.Sym sym=Symbols.get(s);
        String badge=sym!=null&&sym.intraday&&"EGX".equals(sym.market)?"  ⏱":"";
        left.addView(tv(Symbols.display(s)+badge,15,TEXT,true));
        TextView nm=tv(Symbols.nameOf(s),11,MUTED,false);
        nm.setSingleLine(true); nm.setEllipsize(TextUtils.TruncateAt.END);
        left.addView(nm);
        row.addView(left,lp(0,WC,1));
        if(inWatch){
            SparkView spark=new SparkView(this);
            double[] sp=sparks.get(s); if(sp!=null)spark.setData(sp);
            LinearLayout.LayoutParams slp=new LinearLayout.LayoutParams(dpi(64),dpi(30));
            slp.setMargins(dpi(6),0,dpi(6),0); spark.setLayoutParams(slp);
            row.addView(spark);
        }
        LinearLayout right=vbox(); right.setGravity(Gravity.END);
        double[] q=quotes.get(s);
        right.addView(tv(q==null?"—":fmt(q[0]),15,TEXT,true));
        if(q!=null){
            TextView chip=tv(String.format(Locale.US,"%+.2f%%",q[1]),11,Color.WHITE,true);
            chip.setBackground(round(q[1]<0?DOWN:UP,8));
            chip.setPadding(dpi(7),dpi(2),dpi(7),dpi(2));
            right.addView(chip);
        } else right.addView(tv("…",11,MUTED,false));
        row.addView(right);
        ripple(row);
        row.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ select(s); showScreen(SCR_CHART); }});
        if(inWatch)row.setOnLongClickListener(new View.OnLongClickListener(){
            public boolean onLongClick(View v){
                showSheet(Symbols.display(s));
                sheetItem("📈",L("فتح الشارت","Open Chart"),null,false,new Runnable(){
                    public void run(){ hideSheet(); select(s); showScreen(SCR_CHART); }});
                sheetItem("🔔",L("تنبيه سعر","Price Alert"),null,false,new Runnable(){
                    public void run(){ hideSheet(); symbol=s; showScreen(SCR_ALERTS); }});
                sheetItem("🗑",L("حذف من المفضلة","Remove from Watchlist"),null,false,
                    new Runnable(){public void run(){ hideSheet(); toggleFav(s); }});
                return true; }});
        LinearLayout wrap=vbox(); wrap.addView(row); wrap.addView(divider());
        return wrap;
    }
    void refreshQuotes(){
        Set<String> all=new LinkedHashSet<String>(watch);
        if(screen==SCR_MARKETS&&searchBox!=null)
            for(Symbols.Sym s:Symbols.search(searchBox.getText().toString(),filterMarket)){
                all.add(s.yahoo); if(all.size()>80)break; }
        for(final String s:all){
            pool.execute(new Runnable(){public void run(){
                try{ quotes.put(s,YahooClient.quote(s));
                    if(watch.contains(s)&&!sparks.containsKey(s)){
                        try{ sparks.put(s,YahooClient.spark(s)); }catch(Exception ignored){} }
                    ui.post(new Runnable(){public void run(){
                        if(screen==SCR_FAV)buildFavRows();
                        if(screen==SCR_MARKETS)buildMarketRows();
                        if(sidePanel!=null&&sidePanel.getVisibility()==View.VISIBLE
                            &&sideTab==0)refreshSidePanel(); }});
                }catch(Exception ignored){}
            }});
        }
    }

    // sparkline mini chart
    class SparkView extends View {
        double[] data; Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
        SparkView(Context c){ super(c); }
        void setData(double[] d){ data=d; invalidate(); }
        protected void onDraw(Canvas cv){
            if(data==null||data.length<2)return;
            double hi=-1e18,lo=1e18;
            for(double v:data){ hi=Math.max(hi,v); lo=Math.min(lo,v); }
            if(hi==lo){ hi+=1; lo-=1; }
            boolean up=data[data.length-1]>=data[0];
            Path path=new Path();
            for(int i=0;i<data.length;i++){
                float x=(float)i/(data.length-1)*getWidth();
                float y=(float)(getHeight()-2-(data[i]-lo)/(hi-lo)*(getHeight()-4));
                if(i==0)path.moveTo(x,y); else path.lineTo(x,y);
            }
            p.setColor(up?UP:DOWN); p.setStyle(Paint.Style.STROKE);
            p.setStrokeWidth(dp(1.5f)); cv.drawPath(path,p);
        }
    }


    // ================= alerts screen =================
    List<String[]> alerts(){
        List<String[]> out=new ArrayList<String[]>();
        String raw=getSharedPreferences("ob",MODE_PRIVATE).getString("alerts","");
        if(raw.length()>0)for(String line:raw.split("\n")){
            String[] f=line.split("\\|"); if(f.length>=3)out.add(f); }
        return out;
    }
    void saveAlerts(List<String[]> list){
        StringBuilder sb=new StringBuilder();
        for(String[] f:list){ if(sb.length()>0)sb.append("\n");
            sb.append(f[0]).append("|").append(f[1]).append("|").append(f[2]); }
        getSharedPreferences("ob",MODE_PRIVATE).edit().putString("alerts",sb.toString()).apply();
        AlertReceiver.schedule(this);
    }
    LinearLayout buildAlertsScreen(){
        LinearLayout main=vbox();
        main.addView(screenHead("🔔 "+L("تنبيهات الأسعار","Price Alerts"),null));
        LinearLayout card=vbox(); card.setBackground(round(CARD,14));
        card.setPadding(dpi(16),dpi(14),dpi(16),dpi(14));
        LinearLayout.LayoutParams cp=lp(MP,WC,0); cp.setMargins(dpi(12),dpi(6),dpi(12),dpi(10));
        card.setLayoutParams(cp);
        card.addView(tv(L("تنبيه جديد لـ ","New alert for ")+Symbols.display(symbol),
            15,TEXT,true));
        double[] q=quotes.get(symbol);
        card.addView(tv(L("السعر الحالي: ","Current: ")+(q==null?"—":fmt(q[0])),
            12,MUTED,false));
        card.addView(spacer(8));
        alertPrice=new EditText(this);
        alertPrice.setHint(L("سعر التنبيه…","Alert price…"));
        alertPrice.setInputType(android.text.InputType.TYPE_CLASS_NUMBER|
            android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL);
        alertPrice.setTextColor(TEXT); alertPrice.setHintTextColor(MUTED);
        alertPrice.setBackground(round(CHIP,10)); alertPrice.setSingleLine(true);
        alertPrice.setPadding(dpi(14),dpi(11),dpi(14),dpi(11));
        card.addView(alertPrice);
        card.addView(spacer(10));
        LinearLayout btns=hbox();
        TextView above=tv(L("تنبيه فوق ≥","Alert Above ≥"),14,Color.WHITE,true);
        above.setGravity(Gravity.CENTER); above.setBackground(round(UP,10));
        above.setPadding(dpi(8),dpi(12),dpi(8),dpi(12)); ripple(above);
        above.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ addAlert(true); }});
        TextView below=tv(L("تنبيه تحت ≤","Alert Below ≤"),14,Color.WHITE,true);
        below.setGravity(Gravity.CENTER); below.setBackground(round(DOWN,10));
        below.setPadding(dpi(8),dpi(12),dpi(8),dpi(12)); ripple(below);
        below.setOnClickListener(new View.OnClickListener(){
            public void onClick(View v){ addAlert(false); }});
        btns.addView(above,lp(0,WC,1)); btns.addView(spacer(0));
        LinearLayout.LayoutParams bp=lp(0,WC,1); bp.setMargins(dpi(8),0,0,0);
        below.setLayoutParams(bp); btns.addView(below);
        card.addView(btns);
        main.addView(card);
        ScrollView sv=new ScrollView(this);
        alertList=vbox(); sv.addView(alertList);
        main.addView(sv,lp(MP,0,1));
        TextView note=tv(L("يُفحص كل ~15 دقيقة في الخلفية وأثناء فتح التطبيق.",
            "Checked ~every 15 min in background and while open."),11,MUTED,false);
        note.setPadding(dpi(16),dpi(6),dpi(16),dpi(10)); main.addView(note);
        return main;
    }
    void buildAlertRows(){
        alertList.removeAllViews();
        final List<String[]> list=alerts();
        if(list.isEmpty()){
            alertList.addView(emptyState("🔔",L("لا تنبيهات بعد","No alerts yet"),
                L("اعمل تنبيه من الكارت اللي فوق","Create one from the card above")));
            return;
        }
        alertList.addView(sectionHead(L("تنبيهاتي","My Alerts")+" ("+list.size()+")"));
        for(int i=0;i<list.size();i++){
            final int idx=i; String[] f=list.get(i);
            LinearLayout row=hbox(); row.setPadding(dpi(16),dpi(10),dpi(12),dpi(10));
            row.setMinimumHeight(dpi(56));
            row.addView(tv("1".equals(f[1])?"▲":"▼",15,
                "1".equals(f[1])?UP:DOWN,true));
            LinearLayout mid=vbox(); mid.setPadding(dpi(10),0,dpi(10),0);
            mid.addView(tv(Symbols.display(f[0]),15,TEXT,true));
            mid.addView(tv(("1".equals(f[1])?L("فوق أو يساوي ","Above "):
                L("تحت أو يساوي ","Below "))+f[2],12,MUTED,false));
            row.addView(mid,lp(0,WC,1));
            TextView del=tv("🗑",17,DOWN,false); del.setGravity(Gravity.CENTER);
            del.setMinWidth(dpi(44)); del.setMinHeight(dpi(44)); ripple(del);
            del.setOnClickListener(new View.OnClickListener(){
                public void onClick(View v){ list.remove(idx); saveAlerts(list);
                    buildAlertRows(); updateAlertLines();
                    Toast.makeText(MainActivity.this,L("اتحذف","Deleted"),
                        Toast.LENGTH_SHORT).show(); }});
            row.addView(del);
            row.setOnClickListener(new View.OnClickListener(){
                public void onClick(View v){ select(f[0]); showScreen(SCR_CHART); }});
            LinearLayout wrap=vbox(); wrap.addView(row); wrap.addView(divider());
            alertList.addView(wrap);
        }
    }
    void addAlert(boolean above){
        String v=alertPrice.getText().toString().trim();
        if(v.length()==0){ Toast.makeText(this,L("اكتب السعر الأول","Enter a price first"),
            Toast.LENGTH_SHORT).show(); return; }
        try{ Double.parseDouble(v); }catch(Exception e){ return; }
        List<String[]> list=alerts();
        list.add(new String[]{symbol,above?"1":"0",v});
        saveAlerts(list); alertPrice.setText(""); buildAlertRows(); updateAlertLines();
        Toast.makeText(this,"🔔 "+Symbols.display(symbol)+(above?" ≥ ":" ≤ ")+v,
            Toast.LENGTH_SHORT).show();
    }
    void checkAlertsInApp(){
        if(alerts().isEmpty())return;
        pool.execute(new Runnable(){public void run(){
            try{ AlertReceiver.check(MainActivity.this); }catch(Exception ignored){} }});
    }

    // ================= more / settings =================
    LinearLayout buildMoreScreen(){
        LinearLayout main=vbox();
        main.addView(screenHead("☰ "+L("المزيد","More"),null));
        ScrollView sv=new ScrollView(this);
        moreList=vbox(); sv.addView(moreList);
        main.addView(sv,lp(MP,0,1));
        return main;
    }
    void buildMoreRows(){
        moreList.removeAllViews();
        moreList.setPadding(dpi(8),dpi(4),dpi(8),dpi(16));
        moreList.addView(sectionHead(L("الأسواق","Markets")));
        String[][] mk={{"EGX","🇪🇬",L("البورصة المصرية","Egypt EGX")},
            {"US","🇺🇸",L("أمريكا","US")},{"CRYPTO","₿",L("كريبتو","Crypto")},
            {"INDEX","📊",L("مؤشرات وذهب","Indices & Gold")},
            {"FX","💱",L("عملات وسلع","FX & Commodities")}};
        for(final String[] m:mk)
            moreList.addView(menuRow(m[1],m[2],null,new Runnable(){
                public void run(){ filterMarket=m[0]; showScreen(SCR_MARKETS); }}));
        moreList.addView(sectionHead(L("أدوات","Tools")));
        moreList.addView(menuRow("🔔",L("تنبيهات الأسعار","Price Alerts"),
            alerts().isEmpty()?null:""+alerts().size(),new Runnable(){
            public void run(){ showScreen(SCR_ALERTS); }}));
        moreList.addView(menuRow("ƒx",L("المؤشرات الفنية","Indicators"),null,new Runnable(){
            public void run(){ showScreen(SCR_CHART); indicatorSheet(); }}));
        moreList.addView(menuRow("✏️",L("أدوات الرسم","Drawing Tools"),null,new Runnable(){
            public void run(){ showScreen(SCR_CHART); drawingSheet(); }}));
        moreList.addView(menuRow("🕯",L("نوع الشارت","Chart Type"),null,new Runnable(){
            public void run(){ showScreen(SCR_CHART); chartTypeSheet(); }}));
        moreList.addView(sectionHead(L("إعدادات","Settings")));
        moreList.addView(menuRow(dark?"🌙":"☀️",L("الثيم","Theme"),
            dark?L("غامق","Dark"):L("فاتح","Light"),new Runnable(){
            public void run(){ dark=!dark; savePrefs(); recreate(); }}));
        moreList.addView(menuRow("🌐",L("اللغة","Language"),ar?"العربية":"English",
            new Runnable(){public void run(){ ar=!ar; savePrefs(); recreate(); }}));
        moreList.addView(menuRow("⚙️",L("كل الإعدادات","All Settings"),null,new Runnable(){
            public void run(){ showScreen(SCR_SETTINGS); }}));
        moreList.addView(spacer(16));
        TextView about=tv("OpenBar EGX v6.0 · "+Symbols.ALL.size()+" "+
            L("رمز · البيانات من Yahoo Finance","symbols · Data: Yahoo Finance"),
            11,MUTED,false);
        about.setGravity(Gravity.CENTER); moreList.addView(about);
    }
    LinearLayout buildSettingsScreen(){
        LinearLayout main=vbox();
        LinearLayout head=hbox(); head.setPadding(dpi(8),dpi(8),dpi(8),dpi(4));
        head.addView(iconBtn(ar?"›":"‹",new Runnable(){
            public void run(){ showScreen(SCR_MORE); }}));
        head.addView(tv("⚙️ "+L("الإعدادات","Settings"),19,TEXT,true),lp(0,WC,1));
        main.addView(head);
        ScrollView sv=new ScrollView(this);
        settingsList=vbox(); settingsList.setPadding(dpi(8),dpi(4),dpi(8),dpi(16));
        sv.addView(settingsList);
        main.addView(sv,lp(MP,0,1));
        return main;
    }
    void buildSettingsRows(){
        settingsList.removeAllViews();
        settingsList.addView(sectionHead(L("المظهر","Appearance")));
        settingsList.addView(menuRow(dark?"🌙":"☀️",L("الثيم","Theme"),
            dark?L("غامق","Dark"):L("فاتح","Light"),new Runnable(){
            public void run(){
                showSheet(L("الثيم","Theme"));
                sheetItem("🌙",L("غامق","Dark"),null,dark,new Runnable(){
                    public void run(){ dark=true; savePrefs(); recreate(); }});
                sheetItem("☀️",L("فاتح","Light"),null,!dark,new Runnable(){
                    public void run(){ dark=false; savePrefs(); recreate(); }});
            }}));
        settingsList.addView(menuRow("🌐",L("اللغة","Language"),ar?"العربية":"English",
            new Runnable(){public void run(){
                showSheet(L("اللغة","Language"));
                sheetItem(null,"العربية",null,ar,new Runnable(){
                    public void run(){ ar=true; savePrefs(); recreate(); }});
                sheetItem(null,"English",null,!ar,new Runnable(){
                    public void run(){ ar=false; savePrefs(); recreate(); }});
            }}));
        settingsList.addView(sectionHead(L("البيانات","Data")));
        settingsList.addView(menuRow("⟳",L("التحديث التلقائي","Auto-refresh"),
            refreshSec>0?refreshSec+"s":L("مقفول","Off"),new Runnable(){
            public void run(){
                showSheet(L("التحديث التلقائي","Auto-refresh"));
                final int[] opts={0,15,30,60,120};
                for(final int o:opts)
                    sheetItem(null,o==0?L("مقفول","Off"):o+" "+L("ثانية","sec"),
                        null,refreshSec==o,new Runnable(){
                        public void run(){ refreshSec=o; savePrefs(); scheduleAuto();
                            hideSheet(); buildSettingsRows(); }});
            }}));
        settingsList.addView(menuRow("🕐",L("الفريم الافتراضي","Default Timeframe"),
            tf.label,new Runnable(){
            public void run(){
                showSheet(L("الفريم الافتراضي","Default Timeframe"));
                for(final YahooClient.TF t:YahooClient.TF.values())
                    sheetItem(null,t.label,null,tf==t,new Runnable(){
                        public void run(){ tf=t; chart.tf=t; savePrefs();
                            refreshPills(); hideSheet(); buildSettingsRows(); load(); }});
            }}));
        settingsList.addView(sectionHead(L("حول","About")));
        settingsList.addView(menuRow("ℹ️",L("الإصدار","Version"),"6.0",
            new Runnable(){public void run(){}}));
        settingsList.addView(menuRow("📊",L("عدد الرموز","Symbols"),
            ""+Symbols.ALL.size(),new Runnable(){public void run(){}}));
    }

    // ================= prefs / loading =================
    void loadPrefs(){
        SharedPreferences sp=getSharedPreferences("ob",MODE_PRIVATE);
        String saved=sp.getString("watch",null);
        watch=saved!=null&&saved.length()>0?
            new ArrayList<String>(Arrays.asList(saved.split(","))):
            new ArrayList<String>(Arrays.asList(Symbols.DEFAULTS));
        String rec=sp.getString("recent","");
        recent=rec.length()>0?new ArrayList<String>(Arrays.asList(rec.split(","))):
            new ArrayList<String>();
        symbol=sp.getString("symbol","COMI.CA");
        dark=sp.getBoolean("dark",true);
        ar=sp.getBoolean("ar",true);
        refreshSec=sp.getInt("refreshSec",30);
        try{ tf=YahooClient.TF.valueOf(sp.getString("tf","D1")); }
        catch(Exception e){ tf=YahooClient.TF.D1; }
    }
    void savePrefs(){
        StringBuilder sb=new StringBuilder(), rb=new StringBuilder();
        for(String s:watch){ if(sb.length()>0)sb.append(","); sb.append(s); }
        for(String s:recent){ if(rb.length()>0)rb.append(","); rb.append(s); }
        getSharedPreferences("ob",MODE_PRIVATE).edit()
            .putString("watch",sb.toString()).putString("recent",rb.toString())
            .putString("symbol",symbol).putBoolean("dark",dark).putBoolean("ar",ar)
            .putInt("refreshSec",refreshSec).putString("tf",tf.name()).apply();
    }
    void select(String s){
        symbol=s; paneSym[activePane]=s;
        if(s.equals(compareSym)){ compareSym=null; chart.clearCompare(); }
        recent.remove(s); recent.add(0,s);
        while(recent.size()>8)recent.remove(recent.size()-1);
        savePrefs(); load();
    }
    String fmt(double v){ return Math.abs(v)>=1000?String.format(Locale.US,"%,.0f",v):
        Math.abs(v)>=10?String.format(Locale.US,"%.2f",v):String.format(Locale.US,"%.3f",v); }
    String fmtVol(double v){ if(v>=1e9)return String.format(Locale.US,"%.2fB",v/1e9);
        if(v>=1e6)return String.format(Locale.US,"%.2fM",v/1e6);
        if(v>=1e3)return String.format(Locale.US,"%.1fK",v/1e3); return ""+(long)v; }
    void showOhlc(Candle c){
        double ch=c.open==0?0:(c.close-c.open)/c.open*100;
        ohlc.setText(String.format(Locale.US,"O %s  H %s  L %s  C %s  %+.2f%%  Vol %s",
            fmt(c.open),fmt(c.high),fmt(c.low),fmt(c.close),ch,fmtVol(c.volume)));
        ohlc.setTextColor(c.close>=c.open?UP:DOWN);
        if(legendInd!=null&&chart!=null)legendInd.setText(chart.indicatorLegend());
    }
    void load(){
        final int seq=++loadSeq; final String sym=symbol; final YahooClient.TF t=tf;
        final ChartView target=chart;
        paneSym[activePane]=sym; paneTf[activePane]=t;
        chart.symbolLabel=Symbols.display(sym);
        updatePaneHeads();
        if(replayBar!=null&&replayBar.getVisibility()==View.VISIBLE)exitReplayUi();
        title.setText(Symbols.display(sym)+" ⌕");
        subtitle.setText(Symbols.nameOf(sym));
        status.setText(L("جاري تحميل ","Loading ")+Symbols.display(sym)+" "+t.label+" …");
        spinner.setVisibility(View.VISIBLE);
        errorBar.setVisibility(View.GONE);
        pool.execute(new Runnable(){public void run(){
            try{
                final YahooClient.Result r=YahooClient.fetch(sym,t);
                double dHi=Double.NaN,dLo=Double.NaN,wHi=Double.NaN,wLo=Double.NaN,prevClose=Double.NaN;
                try{ YahooClient.Result d=YahooClient.fetch(sym,YahooClient.TF.D1);
                    int n=d.candles.size();
                    Candle lastD=d.candles.get(n-1);
                    dHi=lastD.high; dLo=lastD.low;
                    prevClose=n>1?d.candles.get(n-2).close:lastD.close;
                    wHi=-1e18; wLo=1e18;
                    for(int i=Math.max(0,n-252);i<n;i++){ Candle c=d.candles.get(i);
                        wHi=Math.max(wHi,c.high); wLo=Math.min(wLo,c.low); }
                }catch(Exception ignored){}
                final double fDHi=dHi,fDLo=dLo,fWHi=wHi,fWLo=wLo,fPrev=prevClose;
                ui.post(new Runnable(){public void run(){
                    if(seq!=loadSeq)return;
                    spinner.setVisibility(View.GONE);
                    if(subtitle.getText().length()==0&&r.name.length()>0)subtitle.setText(r.name);
                    target.tf=t;
                    target.symbolLabel=Symbols.display(sym);
                    target.setData(r.candles);
                    String key=sym+"_"+t.name();
                    if(target==chart&&!key.equals(drawKey)){ drawKey=key;
                        target.restoreDrawings(getSharedPreferences("ob",MODE_PRIVATE)
                            .getString("draw_"+key,"")); }
                    updateAlertLines(target,sym);
                    if(compareSym!=null&&!compareSym.equals(sym))fetchCompare();
                    if(sidePanel!=null&&sidePanel.getVisibility()==View.VISIBLE)
                        refreshSidePanel();
                    Candle last=r.candles.get(r.candles.size()-1);
                    double base=!Double.isNaN(fPrev)?fPrev:
                        (r.candles.size()>1?r.candles.get(r.candles.size()-2).close:last.close);
                    double ch=base==0?0:(last.close-base)/base*100;
                    price.setText(fmt(last.close)+
                        (r.currency.length()>0?" "+r.currency:
                         Symbols.isEgx(sym)?" EGP":""));
                    change.setText(String.format(Locale.US,"%+.2f  (%+.2f%%)",
                        last.close-base,ch));
                    change.setTextColor(ch<0?DOWN:UP);
                    showOhlc(last);
                    stats.setText(String.format(Locale.US,
                        L("يوم","Day")+" H %s L %s · 52w H %s L %s · Vol %s",
                        Double.isNaN(fDHi)?"—":fmt(fDHi),Double.isNaN(fDLo)?"—":fmt(fDLo),
                        Double.isNaN(fWHi)?"—":fmt(fWHi),Double.isNaN(fWLo)?"—":fmt(fWLo),
                        fmtVol(last.volume)));
                    status.setText(r.candles.size()+" bars · "+t.label+" · Yahoo · "+
                        L("اسحب/قرّص · ضغطة طويلة للقائمة","drag/pinch · long-press for menu"));
                    if(pendingVisible>0){ target.setVisibleCount(pendingVisible);
                        pendingVisible=-1; }
                    updateLegend(); refreshRail();
                    if(panelOpen)refreshSidePanel();
                }});
            }catch(final Exception e){
                ui.post(new Runnable(){public void run(){
                    if(seq!=loadSeq)return;
                    spinner.setVisibility(View.GONE);
                    status.setText("");
                    errorTxt.setText(e.getMessage());
                    errorBar.setVisibility(View.VISIBLE);
                }});
            }
        }});
    }
}
