import CoreGraphics
import Foundation
import ImageIO
import Vision

/// Reads the text on a photo with Apple's own text reader (Vision). It runs
/// on the phone, costs nothing and sends the photo nowhere.
///
/// This file uses nothing from Expo or UIKit, so the same code also builds on
/// a Mac: `modules/receipt-text/tests/run.sh` reads sample photos with it.
public enum ReceiptReader {
  public enum Failure: Error {
    case cannotOpen
  }

  /// The longest side a photo is read at. A phone photo is bigger than the
  /// reader needs; this keeps small print sharp without holding the whole
  /// photo in memory.
  static let longestSide = 3000

  /// The longest side a small picture is drawn up to before it is read: a
  /// receipt saved from a web page or a screenshot can print each line a few
  /// pixels tall, too small for the reader to tell the lines apart.
  static let enlargedSide = 2000

  /// Each piece of text found, with the middle of its left and right edges
  /// and its height, in pixels from the top left of the photo as it is seen
  /// (turned the right way up).
  public static func read(_ url: URL) throws -> [String: Any] {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else {
      throw Failure.cannotOpen
    }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: longestSide,
    ]
    guard let photo = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
      throw Failure.cannotOpen
    }
    let image = enlarged(photo)
    let width = Double(image.width)
    let height = Double(image.height)

    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    // Receipts are prices, codes and shortened words; "correcting" them into dictionary words does more harm than good.
    request.usesLanguageCorrection = false
    // Read the smallest print too. By default Vision skips text shorter than
    // 1/32 of the photo's height, which is most of the lines on a long receipt.
    request.minimumTextHeight = 0
    let wanted = ["en-GB", "en-US", "fr-FR", "de-DE", "es-ES", "it-IT"]
    if let supported = try? request.supportedRecognitionLanguages() {
      let languages = wanted.filter { supported.contains($0) }
      if !languages.isEmpty {
        request.recognitionLanguages = languages
      }
    }
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])

    // Vision measures from the bottom left as a share of the photo.
    func middle(_ a: CGPoint, _ b: CGPoint) -> [Double] {
      return [Double(a.x + b.x) / 2 * width, (1 - Double(a.y + b.y) / 2) * height]
    }
    let lines: [[String: Any]] = (request.results ?? []).compactMap { seen in
      guard let best = seen.topCandidates(1).first else {
        return nil
      }
      let tall = hypot(Double(seen.topLeft.x - seen.bottomLeft.x) * width, Double(seen.topLeft.y - seen.bottomLeft.y) * height)
      return [
        "text": best.string,
        "left": middle(seen.topLeft, seen.bottomLeft),
        "right": middle(seen.topRight, seen.bottomRight),
        "height": tall,
      ]
    }
    return ["width": width, "height": height, "lines": lines]
  }

  /// A small picture drawn bigger, smoothly, so each line has the pixels the
  /// reader needs; a picture already big enough is left as it is.
  static func enlarged(_ image: CGImage) -> CGImage {
    let longest = max(image.width, image.height)
    guard longest > 0, longest < enlargedSide else {
      return image
    }
    let scale = Double(enlargedSide) / Double(longest)
    let width = Int((Double(image.width) * scale).rounded())
    let height = Int((Double(image.height) * scale).rounded())
    guard let context = CGContext(
      data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
    ) else {
      return image
    }
    context.interpolationQuality = .high
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return context.makeImage() ?? image
  }
}
