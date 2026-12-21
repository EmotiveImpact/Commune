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

/// One go at the scanner. It answers once: with the scanned photos' files,
/// or that the person cancelled, or that it failed.
final class ScanSession: NSObject, VNDocumentCameraViewControllerDelegate {
  /// As many parts as Choose a photo takes from the library.
  static let mostPages = 6
  private var promise: Promise?

  init(_ promise: Promise) {
    self.promise = promise
  }

  func answer(_ result: [String: Any]) {
    promise?.resolve(result)
    promise = nil
  }

  func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
    // A long receipt can be scanned in parts. Each part is its own photo: the app
    // reads them one by one and joins them where their lines repeat, so a line
    // caught in two parts is counted once.
    let count = min(scan.pageCount, ScanSession.mostPages)
    let files = (0..<count).map { ScanSession.save(scan.imageOfPage(at: $0)) }
    let saved = files.compactMap { $0 }
    controller.dismiss(animated: true) {
      if count == 0 {
        self.answer(["status": "cancelled"])
      } else if saved.count == count, let first = saved.first {
        self.answer(["status": "scanned", "uri": first.absoluteString, "pages": saved.map { $0.absoluteString }])
      } else {
        saved.forEach { try? FileManager.default.removeItem(at: $0) }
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

  /// One part of the scan as a JPEG in the app's temporary folder. The app copies it into its own folder when the bill is added.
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
