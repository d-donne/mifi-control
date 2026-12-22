package expo.modules.mifiwatch

import android.content.Context
import android.content.Intent
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

/** Must match `WATCH_TASK` in index.ts. */
private const val TASK_NAME = "MifiWatch"
private const val TASK_TIMEOUT_MS = 3 * 60_000L

/** Runs the app's JavaScript without opening it. */
class WatchService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
    val counts = intent?.extras ?: return null
    return HeadlessJsTaskConfig(TASK_NAME, Arguments.fromBundle(counts), TASK_TIMEOUT_MS, true)
  }

  internal companion object {
    fun start(context: Context, counts: SmsCounts, run: Run) {
      context.startService(
        Intent(context, WatchService::class.java)
          .putExtra("unread", counts.unread)
          .putExtra("inbox", counts.inbox)
          .putExtra("full", run == Run.FULL)
      )
    }
  }
}
