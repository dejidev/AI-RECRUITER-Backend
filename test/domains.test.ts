import assert from "node:assert/strict";
import { test } from "node:test";
import { domainInQuery, domainOf, normalizeWebsite, websiteDomain } from "../src/lib/domains.js";

test("websites are accepted as people type them, as full http(s) addresses", () => {
  assert.equal(normalizeWebsite("acme.ng"), "https://acme.ng/");
  assert.equal(normalizeWebsite(" www.Acme-Foods.com.ng/about "), "https://www.acme-foods.com.ng/about");
  assert.equal(normalizeWebsite("http://acme.ng/careers?x=1"), "http://acme.ng/careers?x=1");
  for (const bad of ["acme", "not a site", "ftp://acme.ng", "javascript:alert(1)", "https://user:pw@acme.ng", "http://127.0.0.1", "https://[::1]/", ""]) {
    assert.equal(normalizeWebsite(bad), null, bad);
  }
});

test("a website gives its host as the domain, unless it's a shared platform", () => {
  assert.equal(websiteDomain("https://www.acme-foods.com.ng/about"), "acme-foods.com.ng");
  assert.equal(domainOf("Careers.Acme.NG."), "careers.acme.ng");
  for (const shared of ["instagram.com", "www.facebook.com", "acme.wixsite.com", "sites.google.com", "linktr.ee", "gmail.com", "shop.myshopify.com"]) {
    assert.equal(domainOf(shared), null, shared);
  }
  assert.equal(domainOf("notgmail.com"), "notgmail.com", "only the platform and its subdomains");
  assert.equal(domainOf("10.0.0.1"), null);
});

test("a lookup query names a domain when it's an email address, a website or a domain", () => {
  assert.equal(domainInQuery("ada@Acme.ng"), "acme.ng");
  assert.equal(domainInQuery(" https://www.acme.ng/jobs "), "acme.ng");
  assert.equal(domainInQuery("careers.acme.ng"), "careers.acme.ng");
  for (const none of ["Acme", "Acme Foods", "Acme Foods Ltd.", "ada@gmail.com", "instagram.com/acme", "ada@", "ada @acme.ng", "10.0.0.1"]) {
    assert.equal(domainInQuery(none), null, none);
  }
});
