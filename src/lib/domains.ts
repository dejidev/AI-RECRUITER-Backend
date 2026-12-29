/*
 * Websites and the domains they give a hiring account. The domain is used to find an
 * existing company (lookup) and, in milestone 16, to verify that a member's work email is
 * really at the company.
 */

/**
 * Sites that host many businesses' pages or email: a website here says nothing about who
 * owns the account, so it gives no domain. Subdomains count too (acme.wixsite.com).
 */
const SHARED_DOMAINS = new Set([
  // Social networks and link pages, where many small businesses have their only page.
  "facebook.com", "fb.com", "instagram.com", "linkedin.com", "twitter.com", "x.com", "tiktok.com",
  "youtube.com", "wa.me", "whatsapp.com", "t.me", "linktr.ee", "beacons.ai", "bio.link", "snapchat.com",
  // Free site builders and shops.
  "google.com", "business.site", "wixsite.com", "wix.com", "wordpress.com", "blogspot.com", "medium.com",
  "notion.site", "carrd.co", "myshopify.com", "square.site", "weebly.com", "godaddysites.com",
  "github.io", "vercel.app", "netlify.app", "selar.co", "selar.com", "jumia.com.ng", "jiji.ng",
  // Email providers, for lookups by email address.
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.uk", "ymail.com", "outlook.com", "hotmail.com",
  "live.com", "msn.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "zoho.com",
  "yandex.com", "mail.com", "gmx.com",
]);

/** A host name with a dot and a top-level part that isn't all digits (so not an IP address). */
const HOST = /^([a-z0-9-]+\.)+[a-z0-9-]*[a-z][a-z0-9-]*$/;

/**
 * A website as typed (acme.ng, www.acme.ng/about, https://acme.ng) as a full http(s)
 * address, or null if it isn't one.
 */
export function normalizeWebsite(input: string): string | null {
  const text = input.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
  if (!HOST.test(url.hostname)) return null;
  return url.href;
}

/** The domain a host name gives, without "www.", or null for a shared platform. */
export function domainOf(hostname: string): string | null {
  let host = hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("www.")) host = host.slice(4);
  if (!HOST.test(host) || host.length > 253) return null;
  const labels = host.split(".");
  for (let i = 0; i < labels.length - 1; i++) {
    if (SHARED_DOMAINS.has(labels.slice(i).join("."))) return null;
  }
  return host;
}

/**
 * The domain a search means, if it looks like one: an email address (ada@acme.ng), a
 * website (www.acme.ng/jobs) or a bare domain. Null for anything else, or a shared platform.
 */
export function domainInQuery(query: string): string | null {
  const text = query.trim();
  if (/\s/.test(text)) return null;
  if (text.includes("@")) return domainOf(text.slice(text.lastIndexOf("@") + 1));
  if (!text.includes(".")) return null;
  const website = normalizeWebsite(text);
  return website ? websiteDomain(website) : null;
}

/** The domain of a normalized website (see normalizeWebsite). */
export function websiteDomain(website: string): string | null {
  return domainOf(new URL(website).hostname);
}
