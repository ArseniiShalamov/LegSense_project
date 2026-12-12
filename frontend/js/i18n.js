
/** Switch languages without reloading the page.
 * Uses LEG_TRANSLATIONS from translations.js.
 * Translates only changed elements during normal operation.
 */

(() => {
  let language = "en";

  try {
    const saved = localStorage.getItem("legsense-language");

    if (["en", "ru", "he"].includes(saved)) {
      language = saved;
    }
  } catch {}

  const originals = new WeakMap();
  const attributeOriginals = new WeakMap();

  const select = document.querySelector("#lang");

  const locales = {
    en: "en-US",
    ru: "ru-RU",
    he: "he-IL",
  };

  const reverse = new Map();

  const longTranslations = Object.entries(
    LEG_TRANSLATIONS
  ).filter(([key]) => key.length > 35);

  for (const [en, variants] of Object.entries(LEG_TRANSLATIONS)) {
    for (const translated of Object.values(variants)) {
      reverse.set(translated, en);
    }
  }

  function translate(source, lang = language) {
    if (typeof source !== "string" || !source.trim()) {
      return source;
    }

    source = source.replace(/\s+/g, " ");

    const clean = source.trim();

    if (reverse.has(clean)) {
      source = source.replace(clean, reverse.get(clean));
    }

    const numbered = source.match(/^(.*?)\s+(\d+)%$/);

    if (numbered && reverse.has(numbered[1])) {
      source =
        reverse.get(numbered[1]) +
        " " +
        numbered[2] +
        "%";
    }

    if (lang === "en") return source;

    if (lang === "ru") {
      source = source.replace(
        /(\d{1,3}),(\d{3})(?!\d)/g,
        "$1\u00a0$2"
      );
    }

    const trimmed = source.trim();
    const entry = LEG_TRANSLATIONS[trimmed];
    const translated = entry?.[lang];

    if (translated !== undefined) {
      return source.replace(trimmed, translated);
    }

    const percent = trimmed.match(/^(.*\.)\s+(\d+)%$/);

    if (percent && LEG_TRANSLATIONS[percent[1]]?.[lang]) {
      return (
        LEG_TRANSLATIONS[percent[1]][lang] +
        " " +
        percent[2] +
        "%"
      );
    }

    const unit = lang === "ru" ? "см" : "ס״מ";
    const volume = lang === "ru" ? "см³" : "סמ״ק";

    if (/^[\d,.−+%()\s-]+cm³(?:\s*\([\d.%-]+\))?$/.test(trimmed)) {
      return source.replace("cm³", volume);
    }

    if (/^[\d,.\s]+cm$/.test(trimmed)) {
      return source.replace("cm", unit);
    }

    if (trimmed.startsWith("Preset volume: ")) {
      return (
        (lang === "ru"
          ? "Примерный объём: "
          : "נפח לדוגמה: ") +
        trimmed.slice(15).replace("cm³", volume)
      );
    }

    if (trimmed.startsWith("Entered leg length: ")) {
      return (
        (lang === "ru"
          ? "Указанная длина ноги: "
          : "אורך הרגל שהוזן: ") +
        trimmed.slice(20).replace("cm", unit)
      );
    }

    if (/^\d{1,2}\/\d{1,2}\/\d{4},/.test(trimmed)) {
      const date = new Date(trimmed);

      if (!isNaN(date)) {
        return date.toLocaleString(locales[lang]);
      }
    }

    if (trimmed.includes("photo(s) selected.")) {
      const n = parseInt(trimmed) || 0;

      return lang === "ru"
        ? `Выбрано фото: ${n}. Выберите ровно 4 снимка.`
        : `נבחרו ${n} תמונות. בחרו בדיוק 4 תמונות.`;
    }

    if (trimmed.length <= 35) {
      return source;
    }

    let messages = source;

    for (const [key, value] of longTranslations) {
      if (value[lang] && messages.includes(key)) {
        messages = messages.split(key).join(value[lang]);
      }
    }

    return messages;
  }

  function translateText(node, lang, remember) {
    if (
      node.parentElement?.closest(
        "script,style,select,code,textarea"
      )
    ) {
      return;
    }

    const current = node.nodeValue;

    if (!current || !current.trim()) return;

    const cached = remember ? originals.get(node) : null;

    const original =
      cached && current === cached.rendered
        ? cached.source
        : current;

    const rendered = translate(original, lang);

    if (current !== rendered) {
      node.nodeValue = rendered;
    }

    if (remember) {
      originals.set(node, {
        source: original,
        rendered,
      });
    }
  }

  function translateAttributes(element, lang, remember) {
    if (element.closest("select option")) return;

    const records = attributeOriginals.get(element) || {};

    for (const attr of ["aria-label", "alt", "title"]) {
      if (!element.hasAttribute(attr)) continue;

      const current = element.getAttribute(attr);
      const record = remember ? records[attr] : null;

      const original =
        record && current === record.rendered
          ? record.source
          : current;

      const rendered = translate(original, lang);

      if (current !== rendered) {
        element.setAttribute(attr, rendered);
      }

      records[attr] = {
        source: original,
        rendered,
      };
    }

    if (remember) {
      attributeOriginals.set(element, records);
    }
  }

  function visit(root, lang = language, remember = true) {
    if (root.nodeType === Node.TEXT_NODE) {
      translateText(root, lang, remember);
      return;
    }

    if (root.nodeType !== Node.ELEMENT_NODE) return;

    if (root.matches("[aria-label],[alt],[title]")) {
      translateAttributes(root, lang, remember);
    }

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT
    );

    while (walker.nextNode()) {
      translateText(walker.currentNode, lang, remember);
    }

    for (const element of root.querySelectorAll(
      "[aria-label],[alt],[title]"
    )) {
      translateAttributes(element, lang, remember);
    }
  }

  const pendingNodes = new Set();

  let frameId = null;

  function observe() {
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-label", "alt", "title"],
    });
  }

  function flushChanges() {
    frameId = null;

    observer.disconnect();

    try {
      for (const node of pendingNodes) {
        if (node.isConnected) {
          visit(node);
        }
      }
    } finally {
      pendingNodes.clear();
      observe();
    }
  }

  function collectChanges(records) {
    for (const record of records) {
      if (
        record.type === "characterData" ||
        record.type === "attributes"
      ) {
        pendingNodes.add(record.target);
      }

      if (record.type === "childList") {
        for (const node of record.addedNodes) {
          if (
            node.nodeType === Node.TEXT_NODE ||
            node.nodeType === Node.ELEMENT_NODE
          ) {
            pendingNodes.add(node);
          }
        }
      }
    }
  }

  const observer = new MutationObserver((records) => {
    collectChanges(records);

    if (pendingNodes.size && frameId === null) {
      frameId = requestAnimationFrame(() => {
        collectChanges(observer.takeRecords());
        flushChanges();
      });
    }
  });

  function apply() {
    observer.disconnect();

    if (frameId !== null) {
      cancelAnimationFrame(frameId);
      frameId = null;
    }

    pendingNodes.clear();

    try {
      document.documentElement.lang = language;

      document.documentElement.dir =
        language === "he" ? "rtl" : "ltr";

      if (select) {
        select.value = language;
      }

      visit(document.body);

      document.title = translate(
        document.documentElement.dataset.pageTitle ||
          "LegSense — A new dimension"
      );
    } finally {
      observe();
    }
  }

  if (select) {
    select.addEventListener("change", () => {
      language = select.value;

      try {
        localStorage.setItem(
          "legsense-language",
          language
        );
      } catch {}

      apply();

      window.dispatchEvent(new Event("resize"));
    });
  }

  window.LegSenseI18n = {
    get language() {
      return language;
    },

    translate,

    translateHTML(html) {
      const doc = new DOMParser().parseFromString(
        html,
        "text/html"
      );

      visit(doc.body, language, false);

      doc.title = translate("LegSense demo report");

      doc.documentElement.lang = language;

      doc.documentElement.dir =
        language === "he" ? "rtl" : "ltr";

      return "<!doctype html>" + doc.documentElement.outerHTML;
    },
  };

  apply();
})();
