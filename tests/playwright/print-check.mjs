import assert from "node:assert/strict";
import { launchBrowser } from "./launch.mjs";

const baseUrl = process.env.MARKDOWNPAD_URL ?? "http://127.0.0.1:1420";
const blankUrl = new URL("?blank=1", baseUrl).toString();
const sampleMarkdown = `# Print Check

Visit https://example.com and [site](https://example.com).

| A | B |
|---|---|
| 1 | 2 |

- [x] 済み
- [ ] 未完了

<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" onerror="window.__xss = 1">
<script>window.__xss = 2</script>
<iframe src="about:blank"></iframe>

![代替テキスト](missing/cat.png) ![](missing/dog.png)

<img src="javascript:alert(1)" alt="生 HTML の代替"> <img src="missing/raw.png">
`;

async function run() {
  const browser = await launchBrowser();

  try {
    const context = await browser.newContext({
      viewport: {
        width: 1100,
        height: 760,
      },
    });
    const consoleErrors = [];

    await context.addInitScript(() => {
      // Dark theme: the print window must follow it on screen and still
      // print black on white.
      try {
        localStorage.setItem("markdownpad.theme.v1", "dark");
      } catch {
        // about:blank (a popup's first document) has no storage.
      }
      Object.defineProperty(window, "print", {
        configurable: true,
        value: () => {
          window.__markdownPadPrintCalls =
            (window.__markdownPadPrintCalls ?? 0) + 1;
        },
      });
    });

    context.on("page", (page) => {
      page.on("console", (message) => {
        if (
          ["error", "warning"].includes(message.type()) &&
          !message.text().includes("React DevTools")
        ) {
          consoleErrors.push(`${message.type()}: ${message.text()}`);
        }
      });
      page.on("pageerror", (error) =>
        consoleErrors.push(`pageerror: ${error.message}`),
      );
    });

    const page = await context.newPage();
    await page.goto(blankUrl, {
      waitUntil: "networkidle",
    });
    await page.waitForSelector(".cm-content");
    await page.click(".cm-content");
    await page.keyboard.insertText(sampleMarkdown);

    const popupPromise = page.waitForEvent("popup");
    await page.keyboard.press("Control+P");
    const printPage = await popupPromise;

    await printPage.waitForSelector(".markdown-print-document h1", {
      state: "attached",
    });
    await printPage.waitForFunction(
      () => window.__markdownPadPrintCalls === 1,
    );

    const metrics = await printPage.evaluate(() => {
      const links = [...document.querySelectorAll("a")].map((link) => ({
        href: link.getAttribute("href"),
        text: link.textContent,
      }));

      return {
        title: document.title,
        bodyClass: document.body.className,
        rootOverflow: getComputedStyle(document.querySelector("#root")).overflow,
        h1: document.querySelector(".markdown-print-document h1")?.textContent,
        paragraph: document.querySelector(".markdown-print-document p")
          ?.textContent,
        links,
        tableText: document.querySelector(".markdown-print-document table")
          ?.textContent,
        printCalls: window.__markdownPadPrintCalls,
      };
    });

    assert.equal(metrics.title, "印刷 - 無題-1");
    assert.match(metrics.bodyClass, /print-route/);
    assert.equal(metrics.rootOverflow, "visible");
    assert.equal(metrics.h1, "Print Check");
    assert.match(metrics.paragraph ?? "", /Visit https:\/\/example\.com and site\./);
    assert.deepEqual(metrics.links, [
      {
        href: "https://example.com",
        text: "site",
      },
    ]);
    assert.match(metrics.tableText ?? "", /A\s+B\s+1\s+2/);
    assert.equal(metrics.printCalls, 1);

    // On screen (around WebView2's print dialog) the window shows only a
    // status line in the app theme; the document is drawn for paper only.
    const appearance = () =>
      printPage.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        background: getComputedStyle(document.body).backgroundColor,
        documentDisplay: getComputedStyle(
          document.querySelector(".markdown-print-document"),
        ).display,
        statusDisplay: getComputedStyle(document.querySelector(".print-status")).display,
        headingColor: getComputedStyle(
          document.querySelector(".markdown-print-document h1"),
        ).color,
      }));
    const onScreen = await appearance();
    assert.equal(onScreen.theme, "dark");
    assert.equal(onScreen.background, "rgb(30, 30, 30)");
    assert.equal(onScreen.documentDisplay, "none");
    assert.notEqual(onScreen.statusDisplay, "none");

    await printPage.emulateMedia({ media: "print" });
    const onPaper = await appearance();
    assert.equal(onPaper.background, "rgb(255, 255, 255)");
    assert.equal(onPaper.documentDisplay, "block");
    assert.equal(onPaper.statusDisplay, "none");
    assert.equal(onPaper.headingColor, "rgb(34, 34, 34)");

    // Raw HTML is sanitized in the real print window.
    const safety = await printPage.evaluate(() => ({
      xss: window.__xss ?? null,
      scripts: document.querySelectorAll(".markdown-print-document script").length,
      iframes: document.querySelectorAll(".markdown-print-document iframe").length,
      onerror: document.querySelector(".markdown-print-document img")?.getAttribute("onerror") ?? null,
      taskBoxes: [...document.querySelectorAll(".task-box")].map((box) => box.textContent),
    }));
    assert.deepEqual(safety, {
      xss: null,
      scripts: 0,
      iframes: 0,
      onerror: null,
      taskBoxes: ["☑", "☐"],
    });

    // Images that cannot be shown (Markdown or raw HTML, unresolvable or
    // failing to load) print their alt text or source, not a broken icon.
    const missingImages = await printPage.evaluate(() => ({
      placeholders: [
        ...document.querySelectorAll(".markdown-print-document .image-unavailable"),
      ].map((placeholder) => placeholder.textContent),
      brokenImages: [...document.querySelectorAll(".markdown-print-document img")].filter(
        (image) => image.complete && image.naturalWidth === 0,
      ).length,
    }));
    assert.deepEqual(missingImages.brokenImages, 0);
    for (const text of ["代替テキスト", "missing/dog.png", "生 HTML の代替", "missing/raw.png"]) {
      assert.ok(
        missingImages.placeholders.includes(text),
        `${text} in ${JSON.stringify(missingImages.placeholders)}`,
      );
    }

    // Failed image loads are expected above; only other problems count.
    consoleErrors.splice(
      0,
      consoleErrors.length,
      ...consoleErrors.filter((message) => !/Failed to load resource/.test(message)),
    );
    assert.deepEqual(consoleErrors, []);

    console.log(JSON.stringify(metrics, null, 2));
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
