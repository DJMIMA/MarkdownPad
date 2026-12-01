import { useEffect, useMemo, useRef } from "react";
import {
  closeCurrentWindow,
  discardStoredPrintDocument,
  readStoredPrintDocument,
} from "./platform";

function currentPrintDocumentId() {
  const searchParams = new URLSearchParams(window.location.search);
  return searchParams.get("print");
}

// An image that fails to load prints its alt text (or its source) instead of
// a broken-image icon, like the editor and like images that cannot be
// resolved at all (see markdown.ts).
function replaceBrokenImage(image: HTMLImageElement) {
  const source = image.getAttribute("src") ?? "";
  const placeholder = document.createElement("span");
  placeholder.className = "image-unavailable";
  placeholder.title = `画像を表示できません: ${source}`;
  placeholder.textContent = image.getAttribute("alt") || source;
  image.replaceWith(placeholder);
}

function waitForImages(container: HTMLElement) {
  const images = Array.from(container.querySelectorAll("img"));

  if (images.length === 0) {
    return Promise.resolve();
  }

  // decode() settles for images that already finished loading too, and
  // rejects for those that failed.
  const loaded = Promise.all(
    images.map((image) =>
      image.decode().catch(() => replaceBrokenImage(image)),
    ),
  );
  const timeout = new Promise<void>((resolve) => {
    window.setTimeout(resolve, 1200);
  });

  return Promise.race([loaded, timeout]);
}

function closeAfterPrint() {
  window.setTimeout(() => {
    void closeCurrentWindow();
  }, 100);
}

export function PrintPage() {
  const documentRef = useRef<HTMLElement | null>(null);
  const printDocumentId = useMemo(() => currentPrintDocumentId(), []);
  const printDocument = useMemo(
    () =>
      printDocumentId ? readStoredPrintDocument(printDocumentId) : null,
    [printDocumentId],
  );

  useEffect(() => {
    document.body.classList.add("print-route");
    return () => document.body.classList.remove("print-route");
  }, []);

  useEffect(() => {
    if (printDocument) {
      document.title = `印刷 - ${printDocument.title}`;
    }
  }, [printDocument]);

  useEffect(() => {
    if (!printDocument || !printDocumentId) {
      return;
    }

    let canceled = false;

    const finishPrint = () => {
      discardStoredPrintDocument(printDocumentId);
      closeAfterPrint();
    };

    window.addEventListener("afterprint", finishPrint, { once: true });

    const timer = window.setTimeout(() => {
      void (async () => {
        if (document.fonts) {
          await document.fonts.ready;
        }

        if (documentRef.current) {
          await waitForImages(documentRef.current);
        }

        if (!canceled) {
          window.focus();
          window.print();
        }
      })();
    }, 150);

    return () => {
      canceled = true;
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", finishPrint);
    };
  }, [printDocument, printDocumentId]);

  if (!printDocument) {
    return (
      <main className="print-missing">
        <h1>印刷データが見つかりません</h1>
      </main>
    );
  }

  return (
    <>
      <style>{printDocument.styles}</style>
      <p className="print-status" role="status">
        印刷の準備をしています…
      </p>
      <main
        className="markdown-print-document"
        ref={documentRef}
        dangerouslySetInnerHTML={{
          __html: printDocument.bodyHtml,
        }}
      />
    </>
  );
}
