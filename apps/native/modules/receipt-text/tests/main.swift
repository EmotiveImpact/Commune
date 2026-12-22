import Foundation

// Reads each photo given on the command line with the same code the phone
// runs (ios/ReceiptReader.swift) and prints what it saw as one JSON object,
// keyed by file name. See run.sh.
var out: [String: Any] = [:]
for path in CommandLine.arguments.dropFirst() {
  let url = URL(fileURLWithPath: path)
  do {
    out[url.lastPathComponent] = try ReceiptReader.read(url)
  } catch {
    out[url.lastPathComponent] = ["error": "\(error)"]
  }
}
let data = try JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
print(String(data: data, encoding: .utf8)!)
