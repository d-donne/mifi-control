package expo.modules.mifiwatch

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.core.net.toUri
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class MifiWatchModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  // Play restricts this prompt; the app is only installed directly.
  @SuppressLint("BatteryLife")
  override fun definition() = ModuleDefinition {
    Name("MifiWatch")

    Function("start") { baseUrl: String, minutes: Int ->
      WatchState(context).start(baseUrl, minutes)
      WatchAlarm.schedule(context, minutes)
    }

    Function("stop") {
      WatchState(context).stop()
      WatchAlarm.cancel(context)
    }

    Function("confirm") { unread: Int, inbox: Int ->
      WatchState(context).confirm(SmsCounts(unread, inbox))
    }

    Function("watchBattery") { needed: Boolean ->
      WatchState(context).watchBattery = needed
    }

    Function("isActive") {
      WatchState(context).isActive()
    }

    Function("isUnrestricted") {
      isUnrestricted(context)
    }

    Function("requestUnrestricted") {
      appContext.throwingActivity.startActivity(
        Intent(
          Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
          "package:${context.packageName}".toUri()
        )
      )
    }
  }
}
