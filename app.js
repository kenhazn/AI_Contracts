/**
 * AI-Contracts MVP front-end.
 *
 * This file intentionally uses only vanilla browser APIs and no external dependencies.
 * Assumptions:
 * - The user provides a CORS-enabled HTTPS endpoint compatible with the Hugging Face
 *   Inference API for text-generation-like models.
 * - The endpoint accepts POST requests with JSON body: { inputs: string, parameters?: {...} }.
 * - The endpoint returns JSON with a top-level generated text, e.g.
 *   [{ generated_text: "..." }] or similar.
 *
 * Limitations:
 * - If the endpoint uses a different schema, the user must adapt this file manually.
 * - This app does not store or transmit any data except to the user-provided Web App URL.
 */

/**
 * Hugging Face Router chat-completions endpoint и модель.
 * Используем OpenAI‑совместимый формат `/v1/chat/completions`.
 */
const HF_API_URL = "https://router.huggingface.co/v1/chat/completions";
const HF_MODEL_ID = "meta-llama/Llama-3.3-70B-Instruct:groq";

/**
 * Keys used in localStorage (only API key is stored).
 */
const STORAGE_KEYS = {
  apiKey: "ai_contracts_api_key",
  feedback: "ai_contracts_feedback"
};

/**
 * Initializes the app on DOMContentLoaded.
 */
document.addEventListener("DOMContentLoaded", () => {
  const apiKeyInput = document.getElementById("apiKey");
  const dealInput = document.getElementById("dealDescription");
  const draftOutput = document.getElementById("draftOutput");
  const statusEl = document.getElementById("status");
  const generateBtn = document.getElementById("generateBtn");
  const copyBtn = document.getElementById("copyBtn");
  const feedbackButtons = document.getElementById("feedbackButtons");
  const likeBtn = document.getElementById("likeBtn");
  const dislikeBtn = document.getElementById("dislikeBtn");

  if (!apiKeyInput || !dealInput || !draftOutput || !statusEl || !generateBtn || !copyBtn || !feedbackButtons || !likeBtn || !dislikeBtn) {
    // Fail fast if DOM is not as expected.
    console.error("AI-Contracts: Missing required DOM elements.");
    return;
  }

  // Restore saved settings.
  apiKeyInput.value = window.localStorage.getItem(STORAGE_KEYS.apiKey) || "";

  /**
   * Persists URL and key to localStorage on blur for mild convenience.
   * Values stay in the browser only; nothing is sent anywhere except to the user URL.
   */
  apiKeyInput.addEventListener("blur", () => {
    window.localStorage.setItem(STORAGE_KEYS.apiKey, apiKeyInput.value.trim());
  });

  /**
   * Helper to set status text and visual style.
   * @param {"ok" | "error" | "info"} kind - High-level state of the last action.
   * @param {string} message - Short, user-facing message.
   */
  function setStatus(kind, message) {
    statusEl.textContent = message;
    statusEl.classList.remove("error", "ok");
    if (kind === "error") statusEl.classList.add("error");
    if (kind === "ok") statusEl.classList.add("ok");
  }

  /**
   * Composes a compact, instructive prompt for the LLM.
   *
   * The prompt:
   * - Asks the model to classify the contract type.
   * - Asks for a full Russian-language draft (plain text).
   * - Appends a checklist for a human lawyer.
   * - Enforces a deterministic, no-explanations output format.
   *
   * @param {string} dealDescription - Short free-text description of the deal in Russian.
   * @returns {string} - The user message for the LLM.
   */
  function buildPrompt(dealDescription) {
    return [
      "Вы – опытный российский юрист по договорному праву.",
      "",
      "На входе: краткое описание сделки от пользователя.",
      "Задача: на основе этого описания:",
      "1) Определить подходящий тип договора (например: оказание услуг, подряд, поставка, аренда, агентский, NDA и т.п.).",
      "2) Сгенерировать полный черновик договора на русском языке в виде plain-text:",
      "   - заголовок договора;",
      "   - обозначения и роли сторон (с пустыми полями, если данных не хватает);",
      "   - предмет договора с привязкой к описанию сделки;",
      "   - ключевые условия (сроки, цена, порядок оплаты, порядок приёмки и т.п.);",
      "   - права и обязанности сторон;",
      "   - ответственность и штрафы (по умолчанию, адаптированные под тип договора);",
      "   - порядок расторжения, форс-мажор, применимое право;",
      "   - прочие стандартные boilerplate-условия;",
      "   - блок для реквизитов сторон.",
      "",
      "3) В конце, после текста договора, добавить короткий блок:",
      "   \"Чек-лист для юриста:\"",
      "   со списком пунктов, которые нужно проверить вручную, например:",
      "   - точность сумм, ставок и валюты;",
      "   - реальные сроки и дедлайны;",
      "   - реквизиты и наименования сторон;",
      "   - ответственность, штрафы, лимиты;",
      "   - специфика услуг/товаров/работ;",
      "   - пропущенные или неопределенные данные.",
      "",
      "Требования к формату вывода:",
      "- Ответ строго в виде готового текста договора и чек-листа, без пояснений к заданию. Если ввод пользователя относится к юридической сфере.",
      "- Без разметки Markdown, без нумерации уровней заголовков через #.",
      "- Можно использовать обычные текстовые заголовки и списки с дефисами.",
      "- Если от пользователя пришло некорректное описание сделки (мусор, запрос не относящийся к юридической сфере и составлению документа), ответь строго фразой: 'Ошибка: некорректное описание сделки'. Никакого другого текста не добавляй.",
      "",
      "Описание сделки пользователя:",
      dealDescription.trim()
    ].join("\n");
  }

  /**
   * Создаёт тело запроса в формате OpenAI‑совместимого chat-completions
   * для Hugging Face Router (`/v1/chat/completions`).
   *
   * @param {string} prompt - Полный текст инструкции + описание сделки.
   * @returns {object} - JSON body для POST на HF Router.
   */
  function createRequestBody(prompt) {
    return {
      model: HF_MODEL_ID,
      messages: [
        {
          role: "user",
          content: prompt
        }
      ],
      stream: false
      // При желании можно добавить:
      //   temperature, max_tokens, top_p и т.п. по спеке Router.
    };
  }

  /**
   * Extracts the plain text answer from a variety of possible LLM response shapes.
   * Tries OpenAI-style response first, then falls back to simple heuristics.
   *
   * @param {any} data - Parsed JSON response from the LLM backend.
   * @returns {string | null} - Extracted text, or null if unsupported.
   */
  function extractTextFromResponse(data) {
    // Hugging Face text-generation typical shape: [ { generated_text: "..." }, ... ]
    if (Array.isArray(data) && data.length > 0) {
      const first = data[0];
      if (first && typeof first.generated_text === "string") {
        return first.generated_text;
      }
      // Some chat models on HF use {generated_text: {...}} or {output_text: "..."}.
      if (typeof first.output_text === "string") return first.output_text;
      if (first.generated_text && typeof first.generated_text === "object") {
        // Fallback: join any string fields from nested object.
        const nested = first.generated_text;
        const nestedKeys = Object.keys(nested).filter((k) => typeof nested[k] === "string");
        if (nestedKeys.length === 1) return String(nested[nestedKeys[0]]);
      }
    }

    // OpenAI / DeepSeek compatible: { choices: [{ message: { content: "..." } }] }
    if (
      data &&
      Array.isArray(data.choices) &&
      data.choices[0] &&
      data.choices[0].message &&
      typeof data.choices[0].message.content === "string"
    ) {
      return data.choices[0].message.content;
    }

    // Some APIs may respond with { output: "..." } or { text: "..." }.
    if (typeof data?.output === "string") return data.output;
    if (typeof data?.text === "string") return data.text;

    // If object has a single string field, use that as a last resort.
    if (data && typeof data === "object") {
      const stringKeys = Object.keys(data).filter((k) => typeof data[k] === "string");
      if (stringKeys.length === 1) {
        return String(data[stringKeys[0]]);
      }
    }

    return null;
  }

  /**
   * Сохраняет фидбек в localStorage для аналитики.
   * 
   * @param {"like" | "dislike"} feedback - Тип фидбека.
   * @param {string} dealDescription - Описание сделки.
   * @param {string} contractText - Сгенерированный текст договора (первые 200 символов для контекста).
   */
  function saveFeedback(feedback, dealDescription, contractText) {
    try {
      const existing = JSON.parse(window.localStorage.getItem(STORAGE_KEYS.feedback) || "[]");
      const feedbackEntry = {
        timestamp: new Date().toISOString(),
        feedback: feedback,
        dealDescription: dealDescription.substring(0, 200), // Первые 200 символов для контекста
        contractPreview: contractText.substring(0, 200), // Первые 200 символов договора
        model: HF_MODEL_ID
      };
      existing.push(feedbackEntry);
      // Храним последние 1000 записей
      const trimmed = existing.slice(-1000);
      window.localStorage.setItem(STORAGE_KEYS.feedback, JSON.stringify(trimmed));
      console.log("Feedback saved:", feedbackEntry);
    } catch (err) {
      console.error("Failed to save feedback:", err);
    }
  }

  /**
   * Показывает кнопки фидбека и сбрасывает их состояние.
   */
  function showFeedbackButtons() {
    feedbackButtons.style.display = "flex";
    likeBtn.classList.remove("active");
    dislikeBtn.classList.remove("active");
    likeBtn.disabled = false;
    dislikeBtn.disabled = false;
  }

  /**
   * Скрывает кнопки фидбека.
   */
  function hideFeedbackButtons() {
    feedbackButtons.style.display = "none";
  }

  /**
   * Обработчик клика на кнопку лайк.
   */
  function handleLikeClick() {
    const deal = dealInput.value.trim();
    const contractText = draftOutput.value;
    
    if (!contractText) return;

    likeBtn.classList.add("active");
    dislikeBtn.classList.remove("active");
    likeBtn.disabled = true;
    dislikeBtn.disabled = true;
    
    saveFeedback("like", deal, contractText);
    setStatus("ok", "Спасибо за отзыв!");
    
    // ---------- ANALYTICS ----------
    sendAnalyticsEvent("feedback_like");
    // -------------------------------
    
    // Через 2 секунды вернуть кнопки в исходное состояние
    setTimeout(() => {
      likeBtn.classList.remove("active");
      likeBtn.disabled = false;
      dislikeBtn.disabled = false;
    }, 2000);
  }

  /**
   * Обработчик клика на кнопку дизлайк.
   */
  function handleDislikeClick() {
    const deal = dealInput.value.trim();
    const contractText = draftOutput.value;
    
    if (!contractText) return;

    dislikeBtn.classList.add("active");
    likeBtn.classList.remove("active");
    likeBtn.disabled = true;
    dislikeBtn.disabled = true;
    
    saveFeedback("dislike", deal, contractText);
    setStatus("ok", "Спасибо за отзыв!");

    // ---------- ANALYTICS ----------
    sendAnalyticsEvent("feedback_dislike");
    // -------------------------------
    
    // Через 2 секунды вернуть кнопки в исходное состояние
    setTimeout(() => {
      dislikeBtn.classList.remove("active");
      likeBtn.disabled = false;
      dislikeBtn.disabled = false;
    }, 2000);
  }

  /**
   * Performs the end-to-end generation flow:
   * - Validates inputs.
   * - Calls the user-provided LLM endpoint with a single POST request.
   * - Updates the draft output and status field.
   */
  async function handleGenerateClick() {
    const apiKey = apiKeyInput.value.trim();
    const deal = dealInput.value.trim();

    // Basic validation with short, loud messages.
    if (!deal) {
      setStatus("error", "Missing deal description");
      return;
    }
    if (!apiKey) {
      setStatus("error", "Missing API key");
      return;
    }

    // Скрываем кнопки фидбека при новой генерации
    hideFeedbackButtons();

    const controller = new AbortController();
    const { signal } = controller;

    setStatus("info", "Generating...");
    generateBtn.disabled = true;

    try {
      const prompt = buildPrompt(deal);
      const body = createRequestBody(prompt);

      const headers = {
        "Content-Type": "application/json",
        // Hugging Face Inference uses Bearer hf_... key.
        Authorization: `Bearer ${apiKey}`
      };

      // ---------- ANALYTICS ----------
      var modelStart = performance.now();
      // -------------------------------
      
      const response = await fetch(HF_API_URL, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal
      });

      if (!response.ok) {
        // Example: "HTTP 403" / "HTTP 401" / "HTTP 404"
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      const text = extractTextFromResponse(data);

      if (!text) {
        throw new Error("Unsupported response shape");
      }

      draftOutput.value = text;
      setStatus("ok", "OK");

      // ---------- ANALYTICS: unified event ----------
      const modelMs = performance.now() - modelStart;
      sendAnalyticsEvent("generation", {
        ms: Math.round(modelMs),
        deal: deal.substring(0, 200)
      });
      // -----------------------------------------------
      
      // Показываем кнопки фидбека после успешной генерации
      showFeedbackButtons();
    } catch (err) {
      // Network or CORS errors usually throw TypeError in the browser.
      if (err instanceof DOMException && err.name === "AbortError") {
        setStatus("error", "Request aborted");
      } else if (err instanceof TypeError) {
        setStatus("error", "Network error or CORS blocked");
      } else if (err && typeof err.message === "string") {
        setStatus("error", err.message);
      } else {
        setStatus("error", "Unexpected error");
      }
      console.error("AI-Contracts error:", err);
    } finally {
      generateBtn.disabled = false;
    }
  }

  /**
   * Copies the entire generated draft to the clipboard, if available.
   */
  async function handleCopyClick() {
    const text = draftOutput.value;
    if (!text) {
      setStatus("error", "Nothing to copy");
      return;
    }

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        // Fallback for very old browsers: select + execCommand.
        draftOutput.focus();
        draftOutput.select();
        document.execCommand("copy");
      }
      setStatus("ok", "Copied");

      // ---------- ANALYTICS ----------
      sendAnalyticsEvent("copy_all");
      // -------------------------------

    } catch (err) {
      setStatus("error", "Copy failed");
      console.error("Copy failed:", err);
    }
  }

  generateBtn.addEventListener("click", handleGenerateClick);
  copyBtn.addEventListener("click", handleCopyClick);
  likeBtn.addEventListener("click", handleLikeClick);
  dislikeBtn.addEventListener("click", handleDislikeClick);

  // Allow Ctrl+Enter / Cmd+Enter to trigger generation from the description field.
  dealInput.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      handleGenerateClick();
    }
  });

  /* ------------------ ANALYTICS MODULE ------------------ */

  const GAS_ANALYTICS_URL = "https://script.google.com/macros/s/AKfycbzzLnd8zRfgcmGg_52XpXAoY6l4RnRf4iM5LUFpNQx3ampuB2w4JOWM2m_7x8WEgmdsQA/exec";

  const ANALYTICS_USER_KEY = "gas_user_id";

  function getUserId() {
    let id = localStorage.getItem(ANALYTICS_USER_KEY);
    if (!id) {
      id = "u_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem(ANALYTICS_USER_KEY, id);
    }
    return id;
  }

  function analyticsStatus(msg) {
    const s = document.getElementById("status");
    if (!s) return;
    s.textContent = msg;
    s.classList.remove("error", "ok");
    s.classList.add("ok");
    setTimeout(() => {
      s.textContent = "";
      s.classList.remove("ok");
    }, 800);
  }

  function sendAnalyticsEvent(eventName, payload = {}) {
    const body = "data=" + encodeURIComponent(JSON.stringify({
      event: eventName,
      userId: getUserId(),
      payload
    }));

    fetch(GAS_ANALYTICS_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    }).then(() => {
      analyticsStatus("↑ logged");
    }).catch(() => {});
  }
  /* ---------------------------------------------------------------------- */
});
