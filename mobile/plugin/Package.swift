// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "SampleShelfFolders",
    platforms: [.iOS(.v16)],
    products: [.library(name: "SampleShelfFolders", targets: ["FoldersPlugin"])],
    dependencies: [.package(url: "https://github.com/ionic-team/capacitor.git", from: "9.0.0")],
    targets: [
        .target(name: "FoldersPlugin", dependencies: [.product(name: "Capacitor", package: "capacitor")], path: "ios/Sources/FoldersPlugin")
    ]
)
