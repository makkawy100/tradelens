package com.youssef.openbar;
import android.app.*;
import android.content.*;
import android.os.*;
/** Background price-alert check, woken by AlarmManager roughly every 15 min.
 *  Alerts stored in prefs "alerts" as lines: symbol|above(1)/below(0)|price */
public class AlertReceiver extends BroadcastReceiver {
    public void onReceive(final Context ctx,Intent intent){
        final PendingResult pr=goAsync();
        new Thread(new Runnable(){ public void run(){
            try{ check(ctx); }catch(Exception ignored){}
            pr.finish();
        }}).start();
    }
    static void check(Context ctx) throws Exception {
        SharedPreferences sp=ctx.getSharedPreferences("ob",Context.MODE_PRIVATE);
        String raw=sp.getString("alerts","");
        if(raw.length()==0)return;
        StringBuilder keep=new StringBuilder();
        for(String line:raw.split("\n")){
            String[] f=line.split("\\|"); if(f.length<3)continue;
            String sym=f[0]; boolean above="1".equals(f[1]);
            double target=Double.parseDouble(f[2]);
            boolean fired=false;
            try{ double last=YahooClient.lastPrice(sym);
                fired=above?last>=target:last<=target;
                if(fired) notify(ctx,sym,above,target,last);
            }catch(Exception ignored){}
            if(!fired){ if(keep.length()>0)keep.append("\n"); keep.append(line); }
        }
        sp.edit().putString("alerts",keep.toString()).apply();
    }
    static void notify(Context ctx,String sym,boolean above,double target,double last){
        NotificationManager nm=(NotificationManager)ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if(Build.VERSION.SDK_INT>=26){
            NotificationChannel ch=new NotificationChannel("alerts","Price alerts",
                NotificationManager.IMPORTANCE_HIGH);
            nm.createNotificationChannel(ch);
        }
        Intent open=new Intent(ctx,MainActivity.class);
        PendingIntent pi=PendingIntent.getActivity(ctx,sym.hashCode(),open,
            PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b=Build.VERSION.SDK_INT>=26?
            new Notification.Builder(ctx,"alerts"):new Notification.Builder(ctx);
        b.setSmallIcon(android.R.drawable.ic_dialog_alert)
         .setContentTitle(Symbols.display(sym)+" price alert")
         .setContentText(Symbols.display(sym)+" is "+String.format(java.util.Locale.US,"%.2f",last)+
             (above?" ≥ ":" ≤ ")+String.format(java.util.Locale.US,"%.2f",target))
         .setContentIntent(pi).setAutoCancel(true);
        nm.notify(sym.hashCode()^(int)(target*100),b.build());
    }
    public static void schedule(Context ctx){
        AlarmManager am=(AlarmManager)ctx.getSystemService(Context.ALARM_SERVICE);
        Intent i=new Intent(ctx,AlertReceiver.class);
        PendingIntent pi=PendingIntent.getBroadcast(ctx,777,i,
            PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        am.setInexactRepeating(AlarmManager.ELAPSED_REALTIME_WAKEUP,
            SystemClock.elapsedRealtime()+60000,15*60*1000L,pi);
    }
}
