import ExpoModulesCore
import UIKit
import VisionKit

/// Receipts for Add a bill, all on the phone and free.
/// `scan` opens Apple's document scanner (the one in Notes and Files): it finds
/// the receipt's edges, squares it up and crops the table away. `read` hands a
/// photo to Apple's text reader and returns what it saw and where; the app
/// then finds the total, the shop and the date (src/lib/receiptText.ts).
public class ReceiptTextModule: Module {
  private var session: ScanSession?

  public func definition() -> ModuleDefinition {
    Name("ReceiptText")

    AsyncFunction("read") { (uri: String) -> [String: Any] in
      guard let url = URL(string: uri), url.isFileURL else {
        throw CannotOpenPhotoException()
      }
      do {
        return try ReceiptReader.read(url)
      } catch {
        throw CannotReadPhotoException()
      }
    }

    AsyncFunction("scan") { (promise: Promise) in
      guard VNDocumentCameraViewController.isSupported,
        let presenter = self.appContext?.utilities?.currentViewController() else {
        promise.resolve(["status": "unavailable"])
        return
      }
      // A scan still waiting from before is answered, so its promise never hangs.
      self.session?.answer(["status": "cancelled"])
      let session = ScanSession(promise)
      self.session = session
      let camera = VNDocumentCameraViewController()
      camera.delegate = session
      presenter.present(camera, animated: true)
    }.runOnQueue(.main)
  }
}

internal final class CannotOpenPhotoException: Exception {
  override var reason: String {
    "That photo could not be opened"
  }
}

internal final class CannotReadPhotoException: Exception {
  override var reason: String {
    "That photo could not be read"
  }
}

/// One go at the scanner. It answers once: with the scanned photo's file,
/// or that the person cancelled, or that it failed.
final class ScanSession: NSObject, VNDocumentCameraViewControllerDelegate {
  private var promise: Promise?

  init(_ promise: Promise) {
    self.promise = promise
  }

  func answer(_ result: [String: Any]) {
    promise?.resolve(result)
    promise = nil
  }

  func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
    // A long receipt can be scanned in parts; they are joined top to bottom into one photo.
    let pages = (0..<min(scan.pageCount, 4)).map { scan.imageOfPage(at: $0) }
    let file = pages.isEmpty ? nil : ScanSession.save(ScanSession.join(pages))
    controller.dismiss(animated: true) {
      if pages.isEmpty {
        self.answer(["status": "cancelled"])
      } else if let file = file {
        self.answer(["status": "scanned", "uri": file.absoluteString])
      } else {
        self.answer(["status": "failed"])
      }
    }
  }

  func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
    controller.dismiss(animated: true) {
      self.answer(["status": "cancelled"])
    }
  }

  func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
    controller.dismiss(animated: true) {
      self.answer(["status": "failed"])
    }
  }

  private static func join(_ pages: [UIImage]) -> UIImage {
    guard pages.count > 1, let first = pages.first else {
      return pages[0]
    }
    let width = first.size.width
    let heights = pages.map { $0.size.width > 0 ? $0.size.height * width / $0.size.width : 0 }
    let format = UIGraphicsImageRendererFormat()
    format.scale = first.scale
    format.opaque = true
    let size = CGSize(width: width, height: heights.reduce(0, +))
    return UIGraphicsImageRenderer(size: size, format: format).image { _ in
      var top: CGFloat = 0
      for (page, height) in zip(pages, heights) {
        page.draw(in: CGRect(x: 0, y: top, width: width, height: height))
        top += height
      }
    }
  }

  /// The scan as a JPEG in the app's temporary folder. The app copies it into its own folder when the bill is added.
  private static func save(_ image: UIImage) -> URL? {
    guard let data = image.jpegData(compressionQuality: 0.8) else {
      return nil
    }
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("receipt-scan-\(UUID().uuidString).jpg")
    do {
      try data.write(to: file, options: .atomic)
      return file
    } catch {
      return nil
    }
  }
}
