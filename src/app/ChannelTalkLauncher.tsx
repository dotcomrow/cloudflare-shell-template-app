"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./ChannelTalkLauncher.module.css";

export default function ChannelTalkLauncher({ frameUrl }: { frameUrl: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const origin = new URL(frameUrl).origin;

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.origin === origin && event.source === frame.current?.contentWindow
          && event.data === "channel-talk:closed") {
        dialog.current?.close();
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [origin]);

  function openChat() {
    dialog.current?.showModal();
    if (loaded) {
      frame.current?.contentWindow?.postMessage("channel-talk:open", origin);
    } else {
      setLoaded(true);
    }
  }

  return (
    <>
      <button className={styles.launcher} type="button" onClick={openChat} aria-haspopup="dialog">
        Chat with support
      </button>
      <dialog className={styles.dialog} ref={dialog} aria-label="Support chat">
        <div className={styles.toolbar}>
          <a href="/contact" onClick={() => dialog.current?.close()}>Contact form</a>
          <button type="button" onClick={() => dialog.current?.close()}>Close chat</button>
        </div>
        {loaded && (
          <iframe
            className={styles.frame}
            ref={frame}
            src={frameUrl}
            title="Channel Talk support messenger"
            referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          />
        )}
      </dialog>
    </>
  );
}
