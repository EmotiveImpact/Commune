package expo.modules.receipttext

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.graphics.Point
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlin.math.hypot
import kotlin.math.max

/**
 * Reads the text on a photo with Google's text reader (ML Kit). It runs on the
 * phone, costs nothing and sends the photo nowhere.
 *
 * It answers in the same shape as the iPhone's reader (ReceiptReader.swift):
 * each piece of text with the middle of its left and right edges and its
 * height, in pixels from the top left of the photo turned the right way up.
 */
internal object ReceiptReader {
  /** The longest side a photo is read at, as on the iPhone: small print stays sharp without holding the whole photo in memory. */
  private const val LONGEST_SIDE = 3000

  /** The longest side a small picture is drawn up to, as on the iPhone: a receipt saved from a web page can print each line a few pixels tall. */
  private const val ENLARGED_SIDE = 2000

  private val reader by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }

  /** Must not be called on the main thread: it waits for the reader. */
  fun read(context: Context, uri: Uri): Map<String, Any> {
    val photo = upright(context, uri)
    try {
      val text = Tasks.await(reader.process(InputImage.fromBitmap(photo, 0)))
      val lines = text.textBlocks.flatMap { it.lines }.mapNotNull { line ->
        val corners = line.cornerPoints
        if (corners == null || corners.size != 4 || line.text.isBlank()) return@mapNotNull null
        // Top left, top right, bottom right, bottom left, as the text runs.
        val (topLeft, topRight, bottomRight, bottomLeft) = corners
        mapOf(
          "text" to line.text,
          "left" to middle(topLeft, bottomLeft),
          "right" to middle(topRight, bottomRight),
          "height" to (apart(topLeft, bottomLeft) + apart(topRight, bottomRight)) / 2,
        )
      }
      return mapOf("width" to photo.width.toDouble(), "height" to photo.height.toDouble(), "lines" to lines)
    } finally {
      photo.recycle()
    }
  }

  private fun middle(a: Point, b: Point) = listOf((a.x + b.x) / 2.0, (a.y + b.y) / 2.0)

  private fun apart(a: Point, b: Point) = hypot((a.x - b.x).toDouble(), (a.y - b.y).toDouble())

  /** The photo, no longer than LONGEST_SIDE and no shorter than ENLARGED_SIDE, turned as the camera said it was held. */
  fun upright(context: Context, uri: Uri): Bitmap {
    val resolver = context.contentResolver
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) } ?: throw CannotOpenPhotoException()
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw CannotOpenPhotoException()
    var sample = 1
    while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= LONGEST_SIDE) sample *= 2
    val decoded = resolver.openInputStream(uri)?.use {
      BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
    } ?: throw CannotOpenPhotoException()
    val turn = resolver.openInputStream(uri)?.use {
      ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    } ?: ExifInterface.ORIENTATION_NORMAL
    val matrix = Matrix()
    when (turn) {
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
      ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.postRotate(90f); matrix.postScale(-1f, 1f) }
      ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.postRotate(270f); matrix.postScale(-1f, 1f) }
    }
    val longest = max(decoded.width, decoded.height)
    val scale = when {
      longest > LONGEST_SIDE -> LONGEST_SIDE.toFloat() / longest
      longest < ENLARGED_SIDE -> ENLARGED_SIDE.toFloat() / longest
      else -> 1f
    }
    if (scale != 1f) matrix.postScale(scale, scale)
    if (matrix.isIdentity) return decoded
    val turned = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
    if (turned !== decoded) decoded.recycle()
    return turned
  }
}
