package expo.modules.mifiwatch

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import android.os.SystemClock

private const val MINUTE_MS = 60_000L
private const val SCREEN_OFF_MIN = 3
private const val AWAY_MIN = 5

internal object WatchAlarm {
  fun schedule(context: Context, minutes: Int) {
    val screenOn = context.getSystemService(PowerManager::class.java).isInteractive
    val delay = if (screenOn) minutes else maxOf(minutes, SCREEN_OFF_MIN)
    // Android's Doze quota for these alarms doesn't apply to apps exempt from battery optimisation.
    context.getSystemService(AlarmManager::class.java).setAndAllowWhileIdle(
      AlarmManager.ELAPSED_REALTIME_WAKEUP,
      SystemClock.elapsedRealtime() + delay * MINUTE_MS,
      operation(context)
    )
  }

  /** Off the MiFi's Wi-Fi. Not a wakeup alarm: it waits until the phone is awake anyway. */
  fun scheduleAway(context: Context) {
    context.getSystemService(AlarmManager::class.java).set(
      AlarmManager.ELAPSED_REALTIME,
      SystemClock.elapsedRealtime() + AWAY_MIN * MINUTE_MS,
      operation(context)
    )
  }

  fun cancel(context: Context) {
    context.getSystemService(AlarmManager::class.java).cancel(operation(context))
  }

  private fun operation(context: Context): PendingIntent = PendingIntent.getBroadcast(
    context,
    0,
    Intent(context, WatchReceiver::class.java),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  )
}

internal fun isUnrestricted(context: Context): Boolean =
  context.getSystemService(PowerManager::class.java)
    .isIgnoringBatteryOptimizations(context.packageName)
