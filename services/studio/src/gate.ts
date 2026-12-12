const CAPTCHA_PATTERNS = [
  /verify you are human/i,
  /checking your browser/i,
  /just a moment\.\.\./i,
  /please complete the security check/i,
  /enable javascript and cookies to continue/i,
];

const AUTH_URL_RE = /\/(login|signin|sign-in|auth\/login|oauth|sso)(\/|\?|$)/i;

export interface PageGateCheckResult {
  blocked: false;
}

export interface PageGateBlockedResult {
  blocked: true;
  code: "auth_required" | "captcha_detected";
  message: string;
}

export function classifyPageGate(params: {
  url: string;
  bodyText: string;
  hasCaptchaIframe: boolean;
  hasVisiblePasswordInput: boolean;
  hasVisibleLoginHeading: boolean;
}): PageGateCheckResult | PageGateBlockedResult {
  if (params.hasCaptchaIframe || CAPTCHA_PATTERNS.some((re) => re.test(params.bodyText))) {
    return {
      blocked: true,
      code: "captcha_detected",
      message:
        "Bot check or CAPTCHA detected on this page. Traversal stopped — please upload screenshots manually or use an un-gated demo URL.",
    };
  }

  if (
    AUTH_URL_RE.test(params.url) ||
    (params.hasVisiblePasswordInput && params.hasVisibleLoginHeading)
  ) {
    return {
      blocked: true,
      code: "auth_required",
      message:
        "Sign-in / authentication wall detected on this URL. Traversal stopped — provide a public demo URL or upload screenshots manually.",
    };
  }

  return { blocked: false };
}
