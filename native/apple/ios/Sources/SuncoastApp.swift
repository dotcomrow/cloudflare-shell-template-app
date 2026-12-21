import AuthenticationServices
import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let bundle = Bundle.main
        guard let name = bundle.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String,
              let appHost = bundle.object(forInfoDictionaryKey: "SuncoastAppHost") as? String,
              let gatewayHost = bundle.object(forInfoDictionaryKey: "SuncoastGatewayHost") as? String,
              let appSlug = bundle.object(forInfoDictionaryKey: "SuncoastAppSlug") as? String else { return }

        let window = UIWindow(windowScene: scene)
        window.rootViewController = UINavigationController(rootViewController: AppViewController(
            name: name, navigation: NativeNavigation(appHost: appHost, gatewayHost: gatewayHost, appSlug: appSlug)
        ))
        window.makeKeyAndVisible()
        self.window = window
    }
}

private final class AppViewController: UIViewController, WKNavigationDelegate,
    ASWebAuthenticationPresentationContextProviding {
    private let navigation: NativeNavigation
    private let homeURL: URL
    private let webView = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
    private let retry = UIButton(type: .system)
    private var authSession: ASWebAuthenticationSession?
    private var permittedCallback: URL?

    init(name: String, navigation: NativeNavigation) {
        self.navigation = navigation
        homeURL = URL(string: "https://\(navigation.appHost)/")!
        super.init(nibName: nil, bundle: nil)
        title = name
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("Use the managed app configuration") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        webView.navigationDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.translatesAutoresizingMaskIntoConstraints = false

        retry.setTitle("Couldn’t load the app. Try again", for: .normal)
        retry.titleLabel?.numberOfLines = 0
        retry.titleLabel?.adjustsFontForContentSizeCategory = true
        retry.titleLabel?.font = .preferredFont(forTextStyle: .body)
        retry.addTarget(self, action: #selector(reloadPage), for: .touchUpInside)
        retry.translatesAutoresizingMaskIntoConstraints = false
        retry.isHidden = true
        view.addSubview(webView)
        view.addSubview(retry)
        let safeArea = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: safeArea.topAnchor),
            webView.leadingAnchor.constraint(equalTo: safeArea.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: safeArea.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: safeArea.bottomAnchor),
            retry.centerXAnchor.constraint(equalTo: safeArea.centerXAnchor),
            retry.centerYAnchor.constraint(equalTo: safeArea.centerYAnchor),
            retry.leadingAnchor.constraint(greaterThanOrEqualTo: safeArea.leadingAnchor, constant: 16),
            retry.trailingAnchor.constraint(lessThanOrEqualTo: safeArea.trailingAnchor, constant: -16),
            retry.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
        ])

        let back = UIBarButtonItem(image: UIImage(systemName: "chevron.backward"), style: .plain,
                                   target: self, action: #selector(goBack))
        back.accessibilityLabel = "Go back"
        back.isEnabled = false
        navigationItem.leftBarButtonItem = back
        let reload = UIBarButtonItem(image: UIImage(systemName: "arrow.clockwise"), style: .plain,
                                     target: self, action: #selector(reloadPage))
        reload.accessibilityLabel = "Reload"
        navigationItem.rightBarButtonItem = reload

        webView.load(URLRequest(url: homeURL))
    }

    @objc private func goBack() {
        webView.goBack()
    }

    @objc private func reloadPage() {
        showRetry(false)
        if let url = webView.url, navigation.isAppURL(url), !navigation.isCallback(url) {
            webView.reload()
        } else {
            webView.load(URLRequest(url: homeURL))
        }
    }

    private func showRetry(_ visible: Bool) {
        retry.isHidden = !visible
        webView.isHidden = visible
    }

    private func openLogin(_ startURL: URL, state: String) {
        guard authSession == nil else { return }
        let session = ASWebAuthenticationSession(
            url: startURL, callback: .https(host: navigation.appHost, path: NativeNavigation.callbackPath)
        ) { [weak self] url, _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                authSession = nil
                if let url, let callback = navigation.confirmedCallback(url, state: state) {
                    permittedCallback = callback
                    webView.load(URLRequest(url: callback))
                } else {
                    showRetry(true)
                }
            }
        }
        session.presentationContextProvider = self
        authSession = session
        if !session.start() {
            authSession = nil
            showRetry(true)
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        view.window!
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if action.targetFrame?.isMainFrame == false { return .allow }
        if navigation.isCallback(url) {
            guard url == permittedCallback, action.targetFrame?.isMainFrame == true else { return .cancel }
            permittedCallback = nil
            return .allow
        }
        if navigation.isAppURL(url) {
            if action.targetFrame != nil { return .allow }
            webView.load(action.request)
        } else {
            let state = UUID().uuidString
            if let start = navigation.loginURL(from: url, state: state) {
                openLogin(start, state: state)
            } else if action.navigationType == .linkActivated && navigation.isWebURL(url) {
                _ = await UIApplication.shared.open(url)
            }
        }
        return .cancel
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        showRetry(false)
        navigationItem.leftBarButtonItem?.isEnabled = webView.canGoBack
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { showRetry(true) }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { showRetry(true) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        showRetry(true)
    }
}
