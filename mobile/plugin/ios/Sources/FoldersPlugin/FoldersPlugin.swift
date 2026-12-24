import Foundation
import UIKit
import UniformTypeIdentifiers
import AVFoundation
import Capacitor

// folders you pick in the files app. a bookmark keeps the permission between starts, files get read where they are
@objc(FoldersPlugin)
public class FoldersPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "FoldersPlugin"
    public let jsName = "Folders"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pick", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forget", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tidy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise)
    ]
    // play with the ringer off too, like any music app
    override public func load() { try? AVAudioSession.sharedInstance().setCategory(.playback) }

    private var picking: CAPPluginCall?
    private var opened: [String: URL] = [:]
    private let shelf = "folders"
    private var marks: [String: Data] {
        get { UserDefaults.standard.dictionary(forKey: shelf) as? [String: Data] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: shelf) }
    }
    private var shareDir: URL { FileManager.default.temporaryDirectory.appendingPathComponent("share", isDirectory: true) }

    // open a remembered folder. the permission stays on while the app runs, the page reads files through it
    private func url(_ id: String) -> URL? {
        if let url = opened[id] { return url }
        guard let data = marks[id] else { return nil }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: data, bookmarkDataIsStale: &stale), url.startAccessingSecurityScopedResource() else { return nil }
        if stale, let fresh = try? url.bookmarkData() { marks[id] = fresh }
        opened[id] = url
        return url
    }

    @objc func pick(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.picking?.reject("cancelled")
            self.picking = call
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
            picker.delegate = self
            self.bridge?.viewController?.present(picker, animated: true)
        }
    }
    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        picking?.reject("cancelled")
        picking = nil
    }
    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = picking else { return }
        picking = nil
        guard let url = urls.first, url.startAccessingSecurityScopedResource(), let data = try? url.bookmarkData() else {
            call.reject("can't open that folder")
            return
        }
        // the same folder picked twice keeps its id
        if let had = marks.keys.first(where: { self.url($0)?.path == url.path }) {
            url.stopAccessingSecurityScopedResource()
            call.resolve(["id": had, "name": url.lastPathComponent, "base": url.absoluteString])
            return
        }
        let id = UUID().uuidString
        marks[id] = data
        opened[id] = url
        call.resolve(["id": id, "name": url.lastPathComponent, "base": url.absoluteString])
    }

    @objc func open(_ call: CAPPluginCall) {
        var bases: [String: String] = [:]
        for id in call.getArray("ids", String.self) ?? [] { if let url = url(id) { bases[id] = url.absoluteString } }
        call.resolve(["bases": bases])
    }
    @objc func forget(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("no id"); return }
        opened.removeValue(forKey: id)?.stopAccessingSecurityScopedResource()
        marks.removeValue(forKey: id)
        call.resolve()
    }

    @objc func list(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let root = url(id) else { call.reject("can't open that folder any more. add it again"); return }
        DispatchQueue.global(qos: .userInitiated).async {
            let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]
            var out: [[String: Any]] = []
            let base = root.standardizedFileURL.path
            let walk = FileManager.default.enumerator(at: root, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles, .skipsPackageDescendants])
            while let file = walk?.nextObject() as? URL {
                guard let v = try? file.resourceValues(forKeys: Set(keys)), v.isRegularFile == true else { continue }
                var path = file.standardizedFileURL.path
                guard path.hasPrefix(base) else { continue }
                path = String(path.dropFirst(base.count))
                while path.hasPrefix("/") { path.removeFirst() }
                out.append(["path": path, "size": v.fileSize ?? 0, "mtime": ((v.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000).rounded()])
            }
            call.resolve(["files": out])
        }
    }

    // stretched loops on their way out: only the last share's files are kept
    @objc func tidy(_ call: CAPPluginCall) {
        try? FileManager.default.removeItem(at: shareDir)
        call.resolve()
    }
    @objc func write(_ call: CAPPluginCall) {
        guard let name = call.getString("name"), let text = call.getString("data"), let data = Data(base64Encoded: text) else { call.reject("nothing to write"); return }
        do {
            try FileManager.default.createDirectory(at: shareDir, withIntermediateDirectories: true)
            let file = shareDir.appendingPathComponent((name as NSString).lastPathComponent)
            try data.write(to: file)
            call.resolve(["uri": file.absoluteString])
        } catch { call.reject("couldn't write it: \(error.localizedDescription)") }
    }
    @objc func share(_ call: CAPPluginCall) {
        let urls = (call.getArray("uris", String.self) ?? []).compactMap { URL(string: $0) }
        guard !urls.isEmpty else { call.reject("nothing to share"); return }
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController else { call.reject("no window"); return }
            let sheet = UIActivityViewController(activityItems: urls, applicationActivities: nil)
            // an ipad needs to know where it points
            sheet.popoverPresentationController?.sourceView = vc.view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: vc.view.bounds.midX, y: vc.view.bounds.maxY - 60, width: 1, height: 1)
            vc.present(sheet, animated: true) { call.resolve() }
        }
    }
}
