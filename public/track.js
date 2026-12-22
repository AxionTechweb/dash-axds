/*!
 * Snippet de captura — Painel de Tracking e Atribuição (white label)
 *
 * Uso na landing page:
 *   <script src="https://SEU-PAINEL/track.js" data-area="TOKEN_PUBLICO_DA_AREA" defer></script>
 *
 * O que faz:
 *  - gera/lê o user_id anônimo (cookie first-party + localStorage);
 *  - captura UTMs e referrer (e guarda o ad_id vindo de utm_content);
 *  - chama /api/identify e /api/event (page_view, initiate_checkout);
 *  - decora links de checkout (Hotmart/Kiwify/Cakto) e WhatsApp com user_id e ad_id;
 *  - mostra ?<param>=<user_id> na URL (ex.: sck) só se a área definir o parâmetro;
 *  - lê/cria os cookies _fbp e _fbc (este a partir do fbclid) e gera um
 *    event_id por evento.
 *
 * O script só fala com o painel. Se a área LIGAR a API de Conversões da Meta
 * (Integrações), é o servidor do painel que repassa os eventos à Meta. Com o
 * "espelho no navegador" marcado, o /api/identify devolve o pixel e o script
 * dispara nele o mesmo evento com o mesmo event_id (a Meta deduplica).
 */
(function () {
  "use strict";

  var script =
    document.currentScript ||
    (function () {
      var all = document.getElementsByTagName("script");
      return all[all.length - 1];
    })();

  if (!script) return;

  var AREA = script.getAttribute("data-area");
  if (!AREA) {
    console.warn("[track] atributo data-area ausente — snippet desativado.");
    return;
  }

  // Base da API: por padrão, a origem de onde o próprio script foi servido.
  var ENDPOINT = script.getAttribute("data-endpoint");
  if (!ENDPOINT) {
    try {
      ENDPOINT = new URL(script.src, location.href).origin;
    } catch (e) {
      console.warn("[track] não foi possível resolver o endpoint.");
      return;
    }
  }

  var UID_KEY = "_tuid";
  var UTM_KEY = "_tutm";
  var ONE_YEAR = 60 * 60 * 24 * 365;
  var ID_ALPHABET =
    "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

  /* ----------------------------------------------------------------- infra */

  function safeGet(store, key) {
    try {
      return store.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function safeSet(store, key, value) {
    try {
      store.setItem(key, value);
    } catch (e) {
      /* storage indisponível (modo privado) — segue só com cookie */
    }
  }

  function getCookie(name) {
    var match = document.cookie.match(
      new RegExp("(^|;\\s*)" + name + "=([^;]*)")
    );
    return match ? decodeURIComponent(match[2]) : null;
  }

  function setCookie(name, value) {
    var secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie =
      name +
      "=" +
      encodeURIComponent(value) +
      "; Max-Age=" +
      ONE_YEAR +
      "; Path=/; SameSite=Lax" +
      secure;
  }

  /** id anônimo compacto e URL-safe (compatível com o sck da Hotmart). */
  function generateId() {
    var out = "";
    var i;
    if (window.crypto && window.crypto.getRandomValues) {
      var bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      for (i = 0; i < 16; i++) out += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
    } else {
      for (i = 0; i < 16; i++) {
        out += ID_ALPHABET[Math.floor(Math.random() * ID_ALPHABET.length)];
      }
    }
    return out;
  }

  function isValidId(value) {
    return typeof value === "string" && /^[0-9A-Za-z]{8,32}$/.test(value);
  }

  /** Cookie e localStorage se espelham: o que existir vence. */
  function resolveUserId() {
    var fromCookie = getCookie(UID_KEY);
    var fromStorage = safeGet(localStorage, UID_KEY);
    var id = isValidId(fromCookie)
      ? fromCookie
      : isValidId(fromStorage)
        ? fromStorage
        : generateId();

    setCookie(UID_KEY, id);
    safeSet(localStorage, UID_KEY, id);
    return id;
  }

  /* ------------------------------------------------------------------ utms */

  var UTM_FIELDS = [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
  ];

  function currentUtms() {
    var params = new URLSearchParams(location.search);
    var found = {};
    var has = false;

    for (var i = 0; i < UTM_FIELDS.length; i++) {
      var key = UTM_FIELDS[i];
      var value = params.get(key);
      if (value) {
        found[key] = value;
        has = true;
      }
    }
    return has ? found : null;
  }

  function storedUtms() {
    try {
      return JSON.parse(safeGet(localStorage, UTM_KEY) || "{}") || {};
    } catch (e) {
      return {};
    }
  }

  /** utm_source que não é origem de anúncio: não apaga a origem guardada. */
  function isWeakSource(source) {
    return /^(organico|orgânico|direto)$/i.test(String(source || ""));
  }

  /**
   * UTMs da URL vencem; sem UTMs na URL, reaproveita as guardadas (navegação
   * interna não perde a origem da visita). utm_source=organico/direto na URL não
   * sobrescreve uma origem de anúncio já guardada.
   */
  function resolveUtms() {
    var fromUrl = currentUtms();
    var stored = storedUtms();
    // Só o utm_source que o próprio script preencheu (UTMs na URL): não é origem real.
    var filled = safeGet(localStorage, "_tutmfill");
    if (fromUrl && filled && fromUrl.utm_source === filled && Object.keys(fromUrl).length === 1) {
      return stored;
    }
    if (fromUrl) {
      if (isWeakSource(fromUrl.utm_source) && stored.utm_source && !isWeakSource(stored.utm_source)) {
        return stored;
      }
      safeSet(localStorage, UTM_KEY, JSON.stringify(fromUrl));
      return fromUrl;
    }
    return stored;
  }

  /* ------------------------------------------------------- cookies da Meta */

  var FB_TTL = 60 * 60 * 24 * 90;

  /**
   * Grava no domínio mais alto que o navegador aceitar (loja.com.br, não
   * www.), como o pixel faz. Sufixo público (ex.: vercel.app) é recusado em
   * silêncio — aí cai para o domínio atual.
   */
  function setFbCookie(name, value) {
    var secure = location.protocol === "https:" ? "; Secure" : "";
    var base = name + "=" + value + "; Max-Age=" + FB_TTL + "; Path=/; SameSite=Lax" + secure;
    var parts = location.hostname.split(".");
    for (var i = parts.length - 2; i > 0; i--) {
      document.cookie = base + "; Domain=." + parts.slice(i).join(".");
      if (getCookie(name) === value) return;
    }
    document.cookie = base;
  }

  /** _fbp do pixel; sem pixel na página, cria no mesmo formato. */
  function resolveFbp() {
    var fbp = getCookie("_fbp");
    if (/^fb\.\d\.\d+\.\d+$/.test(fbp || "")) return fbp;
    fbp = "fb.1." + Date.now() + "." + Math.floor(1000000000 + Math.random() * 8999999999);
    setFbCookie("_fbp", fbp);
    return fbp;
  }

  /** _fbc a partir do fbclid da URL (o clique no anúncio). */
  function resolveFbc() {
    var fbc = getCookie("_fbc");
    var fbclid = new URLSearchParams(location.search).get("fbclid");
    if (fbclid && (!fbc || fbc.slice(-fbclid.length - 1) !== "." + fbclid)) {
      fbc = "fb.1." + Date.now() + "." + fbclid;
      setFbCookie("_fbc", fbc);
    }
    return fbc || null;
  }

  function newEventId() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return generateId() + generateId();
  }

  var USER_ID = resolveUserId();
  var UTMS = resolveUtms();
  var FBP = resolveFbp();
  var FBC = resolveFbc();
  var PAGE_URL = location.origin + location.pathname;
  // Os anúncios usam utm_content={{ad.id}} — é daí que sai o ad_id.
  var AD_ID = UTMS.utm_content || null;

  /* ------------------------------------------------------------------ rede */

  function post(path, data) {
    var url = ENDPOINT + path + "?a=" + encodeURIComponent(AREA);
    var payload = JSON.stringify(data);

    try {
      return fetch(url, {
        method: "POST",
        // text/plain evita o preflight CORS (o servidor faz o parse do JSON).
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: payload,
        keepalive: true,
        mode: "cors",
        credentials: "omit",
      });
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  /**
   * `leadInfo` só vem do tracker.lead (envio de formulário): o servidor grava o
   * lead na aba Leads do painel. { form: "nome do formulário", answers: { campo: valor } }
   */
  function identify(contact, leadInfo) {
    var data = {
      userId: USER_ID,
      referrer: document.referrer || null,
    };
    // Contato informado pela página (ex.: formulário) — vai para o visitante.
    if (contact) {
      if (contact.nome) data.nome = String(contact.nome).slice(0, 120);
      if (contact.email) data.email = String(contact.email).slice(0, 320);
      if (contact.telefone) data.telefone = String(contact.telefone).slice(0, 32);
    }
    for (var i = 0; i < UTM_FIELDS.length; i++) {
      data[UTM_FIELDS[i]] = UTMS[UTM_FIELDS[i]] || null;
    }
    if (leadInfo) data.lead = leadInfo;

    return post("/api/identify", data)
      .then(function (res) {
        return res && res.ok ? res.json() : null;
      })
      .then(function (body) {
        if (body && typeof body.pixel === "string" && /^\d{5,20}$/.test(body.pixel)) {
          enableMirror(body.pixel);
        }
        // Mapa de calor ligado na área: começa a medir esta exibição.
        if (body && body.heat === true) startHeat();
        // Se o servidor devolveu outro id (ex.: o nosso era inválido), adota.
        if (body && isValidId(body.userId) && body.userId !== USER_ID) {
          USER_ID = body.userId;
          setCookie(UID_KEY, USER_ID);
          safeSet(localStorage, UID_KEY, USER_ID);
          decorateAll();
        }
        // UTMs na URL e nos links (Configurações): só quando a área ligou.
        if (body) setUtmUrl(body.utmUrl === true);
        // Id do visitante na URL só quando a área define o parâmetro (Configurações).
        if (body && typeof body.sessionParam === "string" && /^[A-Za-z0-9_]{1,30}$/.test(body.sessionParam)) {
          markPage(body.sessionParam);
        }
      })
      .catch(function () {
        /* silencioso: captura nunca deve quebrar a página */
      });
  }

  /* ---------------------------------------- espelho no pixel do navegador */

  var MIRROR_NAMES = {
    page_view: "PageView",
    initiate_checkout: "InitiateCheckout",
    view_content: "ViewContent",
    lead: "Lead",
    add_to_cart: "AddToCart",
    add_payment_info: "AddPaymentInfo",
    complete_registration: "CompleteRegistration",
    contact: "Contact",
    subscribe: "Subscribe",
  };
  var PIXEL = null;
  var pending = []; // eventos que saíram antes de sabermos o pixel

  function loadPixel() {
    var w = window;
    if (typeof w.fbq !== "function") {
      var f = (w.fbq = function () {
        f.callMethod ? f.callMethod.apply(f, arguments) : f.queue.push(arguments);
      });
      if (!w._fbq) w._fbq = f;
      f.push = f;
      f.loaded = true;
      f.version = "2.0";
      f.queue = [];
      var s = document.createElement("script");
      s.async = true;
      s.src = "https://connect.facebook.net/en_US/fbevents.js";
      (document.head || document.documentElement).appendChild(s);
    }
    try {
      w.fbq("init", PIXEL, { external_id: USER_ID });
    } catch (e) {}
  }

  function mirror(eventName, eventId) {
    var name = MIRROR_NAMES[eventName];
    if (!name) return;
    if (!PIXEL) {
      pending.push([eventName, eventId]);
      return;
    }
    try {
      window.fbq("trackSingle", PIXEL, name, {}, { eventID: eventId });
    } catch (e) {}
  }

  function enableMirror(pixel) {
    if (PIXEL) return;
    PIXEL = pixel;
    loadPixel();
    var queued = pending;
    pending = [];
    for (var i = 0; i < queued.length; i++) mirror(queued[i][0], queued[i][1]);
  }

  function track(eventName) {
    var eventId = newEventId();
    var data = {
      userId: USER_ID,
      eventName: eventName,
      event_id: eventId,
      page_url: PAGE_URL,
      // Página de onde a pessoa chegou a esta (outro site ou página anterior do mesmo site).
      referrer: document.referrer || null,
      fbp: FBP,
      fbc: FBC,
    };
    for (var i = 0; i < UTM_FIELDS.length; i++) {
      data[UTM_FIELDS[i]] = UTMS[UTM_FIELDS[i]] || null;
    }
    mirror(eventName, eventId);
    return post("/api/event", data).catch(function () {});
  }

  /* ----------------------------------------------------------- decoradores */

  function isHotmart(host) {
    return /(^|\.)hotmart\.com$/.test(host);
  }

  function isKiwify(host) {
    return /(^|\.)kiwify\.com(\.br)?$/.test(host);
  }

  function isCakto(host) {
    return /(^|\.)cakto\.com\.br$/.test(host);
  }

  function isWhatsApp(host) {
    return (
      host === "wa.me" ||
      host === "api.whatsapp.com" ||
      host === "web.whatsapp.com"
    );
  }

  /** Qualquer checkout conhecido (para o initiate_checkout). */
  var CHECKOUT_HOST =
    /(hotmart|kiwify|kirvano|perfectpay|payt|cakto|hub\.la|hubla|ticto|cartpanda|ggcheckout|lastlink|eduzz|mundpay|monetizze|greenn|clkdmg|digitalmanager|assiny|doppus|frendz|herospark|kavoo|pagtrust|wiapy|wiven|yampi|checkout)/i;

  /**
   * Páginas de ajuda/reembolso não são IC: a palavra no domínio, no subdomínio
   * (reembolso.cakto.com.br) ou no caminho (pay.exemplo.com/ajuda). A query
   * string fica de fora (UTM com essas palavras não deve tirar o IC).
   */
  var NOT_CHECKOUT_WORDS = /(ajuda|reembolso)/i;

  function isSupportUrl(url) {
    try {
      return NOT_CHECKOUT_WORDS.test(url.hostname + decodeURIComponent(url.pathname));
    } catch (e) {
      return false;
    }
  }

  function isSupportLink(anchor) {
    // data-track-checkout="1" é a marca que o próprio script põe; só a marca
    // colocada pelo site (outro valor) força um link de ajuda a contar.
    var mark = anchor.getAttribute("data-track-checkout");
    if (mark !== null && mark !== "1") return false;
    try {
      return isSupportUrl(new URL(anchor.getAttribute("href"), location.href));
    } catch (e) {
      return false;
    }
  }

  function isCheckoutLink(anchor) {
    if (anchor.hasAttribute("data-track-checkout")) return true;
    try {
      var url = new URL(anchor.getAttribute("href"), location.href);
      return url.hostname !== location.hostname && CHECKOUT_HOST.test(url.hostname);
    } catch (e) {
      return false;
    }
  }

  function setParam(url, key, value) {
    if (value) url.searchParams.set(key, value);
  }

  /**
   * Só preenche se o link ainda não tem o parâmetro. Outro script de rastreio
   * na página (ex.: tag do GTM) pode já ter posto o `sck`/`src` dele — não
   * sobrescrevemos, para os dois não disputarem o mesmo campo.
   */
  function setParamIfAbsent(url, key, value) {
    if (value && !url.searchParams.get(key)) url.searchParams.set(key, value);
  }

  function decorateLink(anchor) {
    var href = anchor.getAttribute("href");
    if (!href || href.charAt(0) === "#") return false;

    var url;
    try {
      url = new URL(href, location.href);
    } catch (e) {
      return false;
    }

    var host = url.hostname.toLowerCase();
    var isCheckout = false;

    if (isHotmart(host)) {
      // Hotmart: user_id no `sck`, ad_id no `src`.
      setParamIfAbsent(url, "sck", USER_ID);
      setParamIfAbsent(url, "src", AD_ID);
      isCheckout = true;
    } else if (isKiwify(host)) {
      // Kiwify: ad_id em utm_content. O parâmetro de rastreio do comprador é
      // enviado em `sck` e `s1` — a Fase 4 confirma qual deles a Kiwify
      // devolve no webhook (doc oficial) e então podemos enxugar.
      setParamIfAbsent(url, "sck", USER_ID);
      setParam(url, "s1", USER_ID);
      setParam(url, "utm_content", AD_ID);
      isCheckout = true;
    } else if (isCakto(host)) {
      // Cakto: user_id no `sck` (volta no webhook em data.sck), ad_id em utm_content.
      setParamIfAbsent(url, "sck", USER_ID);
      setParamIfAbsent(url, "utm_content", AD_ID);
      isCheckout = true;
    } else if (isWhatsApp(host)) {
      var text = url.searchParams.get("text") || "";
      if (text.indexOf(USER_ID) === -1) {
        url.searchParams.set("text", text + " (ref: " + USER_ID + ")");
      }
    } else {
      return false;
    }

    anchor.setAttribute("href", url.toString());
    // Ajuda/reembolso da plataforma (reembolso.cakto.com.br) leva o sck, mas não é checkout.
    if (isCheckout && isSupportUrl(url)) isCheckout = false;
    if (isCheckout && !anchor.hasAttribute("data-track-checkout")) anchor.setAttribute("data-track-checkout", "1");
    return isCheckout;
  }

  /**
   * Mostra o id do visitante na barra de endereço (`?<param>=<user_id>`, ex.: sck), sem
   * recarregar a página (history.replaceState) e sem gerar nova entrada no
   * histórico. Sempre o id DESTE navegador: um link copiado com o id de outra
   * pessoa é corrigido na chegada.
   */
  function markPage(param) {
    if (!window.history || !history.replaceState || !window.URL) return;
    try {
      var url = new URL(location.href);
      var previous = url.searchParams.get(param);
      if (previous === USER_ID) return;
      url.searchParams.set(param, USER_ID);
      history.replaceState(history.state, "", url.toString());
      // Link compartilhado com o id de OUTRA pessoa: o site pode já ter copiado
      // esse id da URL para os links (ex.: sck no checkout). Troca pelo deste
      // navegador, senão a venda casaria com quem compartilhou.
      if (previous) replaceLinkParam(param, previous, USER_ID);
    } catch (e) {
      // URL inesperada: só não marca.
    }
  }

  function replaceLinkParam(param, from, to) {
    var anchors = document.querySelectorAll("a[href]");
    for (var i = 0; i < anchors.length; i++) {
      try {
        var link = new URL(anchors[i].href, location.href);
        if (link.searchParams.get(param) !== from) continue;
        link.searchParams.set(param, to);
        anchors[i].setAttribute("href", link.toString());
      } catch (e) {
        // href estranho: deixa como está.
      }
    }
  }

  function decorateAll() {
    var anchors = document.querySelectorAll("a[href]");
    for (var i = 0; i < anchors.length; i++) {
      decorateLink(anchors[i]);
      if (UTM_URL) addUtms(anchors[i], "href");
    }
    if (UTM_URL) {
      var frames = document.querySelectorAll("iframe[src], iframe[data-src]");
      for (var j = 0; j < frames.length; j++) {
        addUtms(frames[j], frames[j].hasAttribute("data-src") ? "data-src" : "src");
      }
    }
  }

  /* ------------------------------------------------- UTMs na URL e nos links */

  /**
   * Ligado por área (Configurações › "Mostrar as UTMs na URL"): a barra de
   * endereço e TODOS os links e iframes da página levam utm_source, utm_medium,
   * utm_campaign, utm_content e utm_term. Valor que já está no link nunca é
   * trocado. Origem de cada UTM: a URL → a última chegada por anúncio guardada
   * neste navegador → as UTMs do referrer; sem nada disso, utm_source = site de
   * onde veio (ex.: www.google.com) ou "direto". A atribuição não muda: o
   * painel continua lendo as UTMs reais (resolveUtms), não esse preenchimento.
   */
  var UTM_URL_KEY = "_tutmurl";
  var UTM_URL = safeGet(localStorage, UTM_URL_KEY) === "1";
  var SHOWN_UTMS = null;

  function shownUtms() {
    if (SHOWN_UTMS) return SHOWN_UTMS;
    var out = {};
    var ref = null;
    try {
      ref = document.referrer ? new URL(document.referrer) : null;
    } catch (e) {
      ref = null;
    }
    for (var i = 0; i < UTM_FIELDS.length; i++) {
      var key = UTM_FIELDS[i];
      var value = UTMS[key] || (ref && ref.searchParams.get(key)) || "";
      if (value) out[key] = String(value).slice(0, 255);
    }
    if (!out.utm_source) {
      out.utm_source = ref && ref.hostname && ref.hostname !== location.hostname ? ref.hostname : "direto";
      safeSet(localStorage, "_tutmfill", out.utm_source);
    }
    SHOWN_UTMS = out;
    return out;
  }

  function addUtms(el, attr) {
    var raw = el.getAttribute(attr);
    if (!raw || raw.charAt(0) === "#") return;
    try {
      var url = new URL(raw, location.href);
      if (url.protocol !== "https:" && url.protocol !== "http:") return;
      var utms = shownUtms();
      var changed = false;
      for (var key in utms) {
        if (utms.hasOwnProperty(key) && !url.searchParams.has(key)) {
          url.searchParams.set(key, utms[key]);
          changed = true;
        }
      }
      if (changed) el.setAttribute(attr, url.toString());
    } catch (e) {
      // link estranho: deixa como está.
    }
  }

  /** Mostra as UTMs na barra de endereço, sem recarregar nem criar entrada no histórico. */
  function markUtms() {
    if (!window.history || !history.replaceState || !window.URL) return;
    // A URL já chegou com UTMs (ex.: utm_source=organico): fica como veio, sem misturar.
    if (currentUtms()) return;
    try {
      var url = new URL(location.href);
      var utms = shownUtms();
      var changed = false;
      for (var key in utms) {
        if (utms.hasOwnProperty(key) && !url.searchParams.has(key)) {
          url.searchParams.set(key, utms[key]);
          changed = true;
        }
      }
      if (changed) history.replaceState(history.state, "", url.toString());
    } catch (e) {
      // URL inesperada: só não marca.
    }
  }

  /** A área ligou/desligou: guarda para as próximas páginas já saírem marcadas. */
  function setUtmUrl(enabled) {
    safeSet(localStorage, UTM_URL_KEY, enabled ? "1" : "0");
    if (enabled === UTM_URL) return;
    UTM_URL = enabled;
    if (enabled) {
      markUtms();
      decorateAll();
    }
  }

  /* ---------------------------------------------------------- mapa de calor */

  /**
   * Só roda quando a área liga o Mapa de Calor (o /api/identify avisa). Mede,
   * desde a abertura da página: rolagem máxima, até 30 cliques (só a posição) e
   * os segundos em que cada faixa de 5% da página ficou na tela. Manda um resumo
   * quando a aba some ou a página fecha (sendBeacon); o servidor fica com o de
   * maior duração de cada exibição. Nada que a pessoa digita é coletado; dos
   * botões de checkout vai a posição na página, o texto do botão e o destino
   * (sem query string), para contar os cliques em cada um.
   */
  var heatStarted = false;
  function startHeat() {
    if (heatStarted) return;
    heatStarted = true;
    var VIEW_ID = newEventId();
    var start = Date.now();
    var clicks = [];
    var checkoutClicks = []; // [nº do botão na página, texto do botão, destino, % da página onde ele está]
    var checkoutClicked = false; // algum desses cliques foi em checkout (os de WhatsApp não marcam a visita)
    var bands = [];
    for (var i = 0; i < 20; i++) bands.push(0);
    var depth = 0;
    var docH = 1;
    var lastY = 0;
    var lastT = Date.now();
    var visible = document.visibilityState !== "hidden";
    var scrollTimer = 0;

    function tick() {
      var now = Date.now();
      // Aba escondida não conta; nenhum intervalo passa de 60 s (computador que dormiu).
      var secs = Math.min(60, (now - lastT) / 1000);
      var vh = window.innerHeight || 0;
      var H = Math.max(
        document.body ? document.body.scrollHeight : 0,
        document.documentElement.scrollHeight,
        1
      );
      lastT = now;
      if (visible) {
        for (var b = Math.floor((lastY * 20) / H); b < 20 && (b * H) / 20 < lastY + vh; b++) {
          bands[b] += secs;
        }
      }
      lastY = window.pageYOffset || 0;
      depth = Math.max(depth, Math.min(100, Math.round(((lastY + vh) * 100) / H)));
      docH = H;
    }

    function send() {
      tick();
      var a = [];
      for (var j = 0; j < 20; j++) a.push(Math.round(bands[j] * 10) / 10);
      var payload = JSON.stringify({
        id: VIEW_ID,
        userId: USER_ID,
        url: PAGE_URL,
        w: window.innerWidth || 0,
        h: Math.round(docH),
        d: depth,
        s: Math.round((Date.now() - start) / 1000),
        c: clicks.slice(0, 30),
        b: a,
        ad: AD_ID,
        k: checkoutSent || checkoutClicked ? 1 : 0,
        ck: checkoutClicks.slice(0, 10),
      });
      var url = ENDPOINT + "/api/heat?a=" + encodeURIComponent(AREA);
      try {
        if (navigator.sendBeacon) {
          navigator.sendBeacon(url, new Blob([payload], { type: "text/plain;charset=UTF-8" }));
          return;
        }
      } catch (e) {
        // cai no fetch abaixo
      }
      try {
        fetch(url, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=UTF-8" },
          body: payload,
          keepalive: true,
          mode: "cors",
          credentials: "omit",
        }).catch(function () {});
      } catch (e) {
        // silencioso
      }
    }

    tick();
    setInterval(tick, 5000);
    window.addEventListener(
      "scroll",
      function () {
        if (!scrollTimer) {
          scrollTimer = setTimeout(function () {
            scrollTimer = 0;
            tick();
          }, 250);
        }
      },
      { passive: true }
    );
    document.addEventListener("visibilitychange", function () {
      tick();
      visible = document.visibilityState !== "hidden";
      if (!visible) send();
    });
    window.addEventListener("pagehide", send);
    document.addEventListener(
      "click",
      function (e) {
        // Clique de teclado (sem posição) não conta.
        if (clicks.length < 30 && (e.clientX || e.clientY)) {
          clicks.push([
            Math.round((e.clientX * 1000) / Math.max(1, document.documentElement.clientWidth)),
            Math.round(e.clientY + (window.pageYOffset || 0)),
          ]);
        }
        var anchor = e.target && e.target.closest ? e.target.closest("a[href]") : null;
        // Botões de checkout e de WhatsApp (sites que vendem pela conversa), numerados à parte.
        var kind = !anchor
          ? ""
          : isCheckoutLink(anchor) && !isSupportLink(anchor)
            ? "checkout"
            : isWhatsAppLink(anchor)
              ? "whatsapp"
              : "";
        if (kind && checkoutClicks.length < 10) {
          checkoutClicks.push(checkoutButton(anchor, kind));
          if (kind === "checkout") checkoutClicked = true;
          // A página vai sair para o checkout/WhatsApp: manda o resumo já.
          send();
        }
      },
      true
    );
  }

  /** Identifica um botão de checkout ou WhatsApp: ordem entre os do mesmo tipo na página, texto e destino. */
  function checkoutButton(anchor, kind) {
    var all = document.querySelectorAll("a[href]");
    var index = 0;
    for (var i = 0, n = 0; i < all.length; i++) {
      var same =
        kind === "whatsapp"
          ? isWhatsAppLink(all[i]) && !(isCheckoutLink(all[i]) && !isSupportLink(all[i]))
          : isCheckoutLink(all[i]) && !isSupportLink(all[i]);
      if (!same) continue;
      n++;
      if (all[i] === anchor) {
        index = n;
        break;
      }
    }
    var label = (anchor.getAttribute("aria-label") || anchor.innerText || anchor.textContent || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
    var target = "";
    try {
      var u = new URL(anchor.getAttribute("href"), location.href);
      target = (u.hostname + u.pathname).slice(0, 200);
    } catch (err) {}
    var H = Math.max(document.body ? document.body.scrollHeight : 0, document.documentElement.scrollHeight, 1);
    var top = 0;
    try {
      top = anchor.getBoundingClientRect().top + (window.pageYOffset || 0);
    } catch (err) {}
    var pos = Math.max(0, Math.min(100, Math.round((top * 100) / H)));
    return [index, label, target, pos];
  }

  /* ------------------------------------------------------------------ boot */

  identify();
  track("page_view");
  if (UTM_URL) markUtms();
  decorateAll();

  // Links criados depois (SPA, popups, builders) também são decorados.
  if (window.MutationObserver) {
    var scheduled = false;
    new MutationObserver(function () {
      if (scheduled) return;
      scheduled = true;
      setTimeout(function () {
        scheduled = false;
        decorateAll();
      }, 300);
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  var checkoutSent = false;
  var whatsappSent = false;

  function isWhatsAppLink(anchor) {
    try {
      var url = new URL(anchor.href, location.href);
      return isWhatsApp(url.hostname) || url.protocol === "whatsapp:";
    } catch (e) {
      return false;
    }
  }

  // Rede de segurança: decora no clique (captura) e marca o initiate_checkout.
  document.addEventListener(
    "click",
    function (event) {
      var anchor = event.target && event.target.closest
        ? event.target.closest("a[href]")
        : null;
      if (!anchor) return;

      var decorated = decorateLink(anchor);
      // Um initiate_checkout por carregamento de página.
      if ((decorated || isCheckoutLink(anchor)) && !isSupportLink(anchor) && !checkoutSent) {
        checkoutSent = true;
        track("initiate_checkout");
      }
      // Clique num link de WhatsApp (ex.: botão da página de obrigado): um por
      // carregamento. Só para o painel (Funil da oferta) — não vai para a Meta.
      if (!whatsappSent && isWhatsAppLink(anchor)) {
        whatsappSent = true;
        track("whatsapp_click");
      }
    },
    true
  );

  // Formulário da página (aba Webinário): "form_start" quando a pessoa começa a
  // preencher um campo e "form_submit" quando envia — um de cada por carregamento.
  // Só o fato, nada do que foi digitado. Ficam no painel (não vão para a Meta).
  var formStarted = false;
  var formSubmitted = false;
  function isFormField(el) {
    if (!el || !el.tagName) return false;
    var tag = el.tagName.toLowerCase();
    if (tag === "textarea" || tag === "select") return true;
    if (tag !== "input") return false;
    var type = (el.getAttribute("type") || "text").toLowerCase();
    return !/^(hidden|submit|button|reset|image)$/.test(type);
  }
  document.addEventListener(
    "focusin",
    function (event) {
      if (formStarted || !isFormField(event.target)) return;
      formStarted = true;
      track("form_start");
    },
    true
  );
  document.addEventListener(
    "submit",
    function () {
      if (formSubmitted) return;
      formSubmitted = true;
      if (!formStarted) {
        formStarted = true;
        track("form_start");
      }
      track("form_submit");
    },
    true
  );

  // API mínima para eventos customizados da própria página.
  /**
   * Lead de formulário: grava nome/e-mail/telefone no visitante e SÓ DEPOIS
   * manda o evento "lead" — assim a API de Conversões já sai com o contato.
   * Uso: window.tracker.lead({ nome: "...", email: "...", telefone: "...",
   *        formulario: "Diagnóstico", respostas: { empresa: "...", objetivo: ["..."] } })
   * Com e-mail ou telefone, o lead aparece na aba Leads do painel (e recebe a
   * mensagem automática de WhatsApp, se ligada na área).
   */
  var leadSent = false;
  function lead(contact) {
    if (leadSent) return Promise.resolve();
    leadSent = true;
    contact = contact || {};
    var answers = {};
    var src = contact.respostas && typeof contact.respostas === "object" ? contact.respostas : {};
    var keys = Object.keys(src).slice(0, 20);
    for (var k = 0; k < keys.length; k++) {
      var v = src[keys[k]];
      var key = String(keys[k]).slice(0, 60);
      if (Array.isArray(v)) {
        answers[key] = v.slice(0, 20).map(function (x) { return String(x).slice(0, 200); });
      } else if (v !== null && v !== undefined && v !== "") {
        answers[key] = String(v).slice(0, 500);
      }
    }
    var leadInfo = {
      form: contact.formulario ? String(contact.formulario).slice(0, 60) : null,
      page: location.href.slice(0, 2048),
      answers: answers,
    };
    return identify(contact, leadInfo).then(function () {
      return track("lead");
    });
  }

  window.tracker = {
    track: track,
    lead: lead,
    getUserId: function () {
      return USER_ID;
    },
  };
})();
