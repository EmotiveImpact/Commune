package expo.modules.receipttext

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.net.Uri
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.UUID
import kotlin.concurrent.thread

/**
 * Receipts for Add a bill, all on the phone and free: the Android side of
 * modules/receipt-text, answering exactly as the iPhone side does.
 *
 * `scan` opens Google's document scanner (the one in Google Drive): it finds
 * the receipt's edges, squares it up and crops the table away. `read` hands a
 * photo to Google's text reader and returns what it saw and where; the app
 * then finds the total, the shop, the date and each line (src/lib/receiptText.ts).
 */
class ReceiptTextModule : Module() {
  private var waiting: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("ReceiptText")

    AsyncFunction("read") { uri: String ->
      val context = appContext.reactContext ?: throw CannotOpenPhotoException()
      val photo = Uri.parse(uri)
      if (photo.scheme != "file" && photo.scheme != "content") throw CannotOpenPhotoException()
      try {
        ReceiptReader.read(context, photo)
      } catch (error: CannotOpenPhotoException) {
        throw error
      } catch (error: Exception) {
        throw CannotReadPhotoException()
      }
    }

    AsyncFunction("scan") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.resolve(mapOf("status" to "unavailable"))
        return@AsyncFunction
      }
      // A scan still waiting from before is answered, so its promise never hangs.
      answer(mapOf("status" to "cancelled"))
      waiting = promise
      val options = GmsDocumentScannerOptions.Builder()
        .setGalleryImportAllowed(false)
        .setPageLimit(PAGE_LIMIT)
        .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
        .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
        .build()
      // No Google Play services, or too little memory for the scanner: the app opens the ordinary camera instead.
      GmsDocumentScanning.getClient(options).getStartScanIntent(activity)
        .addOnSuccessListener { sender ->
          try {
            activity.startIntentSenderForResult(sender, SCAN_REQUEST, null, 0, 0, 0)
          } catch (error: Exception) {
            answer(mapOf("status" to "unavailable"))
          }
        }
        .addOnFailureListener { answer(mapOf("status" to "unavailable")) }
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, payload ->
      if (payload.requestCode != SCAN_REQUEST || waiting == null) return@OnActivityResult
      if (payload.resultCode != Activity.RESULT_OK) {
        answer(mapOf("status" to "cancelled"))
        return@OnActivityResult
      }
      val pages = GmsDocumentScanningResult.fromActivityResultIntent(payload.data)?.pages.orEmpty().mapNotNull { it.imageUri }
      val context = appContext.reactContext
      if (pages.isEmpty() || context == null) {
        answer(mapOf("status" to if (pages.isEmpty()) "cancelled" else "failed"))
        return@OnActivityResult
      }
      // Joining pages is real work, so it's kept off the main thread.
      thread(name = "receipt-scan") {
        val file = try { ScanPages.save(context, pages.take(PAGE_LIMIT)) } catch (error: Exception) { null }
        answer(if (file != null) mapOf("status" to "scanned", "uri" to Uri.fromFile(file).toString()) else mapOf("status" to "failed"))
      }
    }
  }

  @Synchronized
  private fun answer(result: Map<String, Any>) {
    waiting?.resolve(result)
    waiting = null
  }

  private companion object {
    const val SCAN_REQUEST = 0x5ca7
    const val PAGE_LIMIT = 4
  }
}

/** A long receipt can be scanned in parts; they are joined top to bottom into one photo, as on the iPhone. */
internal object ScanPages {
  fun save(context: Context, pages: List<Uri>): File {
    val photos = pages.map { ReceiptReader.upright(context, it) }
    try {
      val joined = if (photos.size == 1) photos[0] else join(photos)
      // The scan as a JPEG in the app's cache. The app copies it into its own folder when the bill is added.
      val file = File(context.cacheDir, "receipt-scan-${UUID.randomUUID()}.jpg")
      file.outputStream().use { joined.compress(Bitmap.CompressFormat.JPEG, 80, it) }
      if (joined !== photos[0]) joined.recycle()
      return file
    } finally {
      photos.forEach { it.recycle() }
    }
  }

  private fun join(photos: List<Bitmap>): Bitmap {
    val width = photos[0].width
    val heights = photos.map { if (it.width > 0) it.height * width / it.width else 0 }
    val joined = Bitmap.createBitmap(width, heights.sum(), Bitmap.Config.ARGB_8888)
    val canvas = Canvas(joined)
    canvas.drawColor(Color.WHITE)
    val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    var top = 0
    photos.zip(heights).forEach { (photo, height) ->
      canvas.drawBitmap(photo, null, Rect(0, top, width, top + height), paint)
      top += height
    }
    return joined
  }
}

internal class CannotOpenPhotoException : CodedException("That photo could not be opened")

internal class CannotReadPhotoException : CodedException("That photo could not be read")
