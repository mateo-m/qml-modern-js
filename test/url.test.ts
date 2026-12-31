import { expect, test } from "bun:test";

import { HostUrl, HostUrlSearchParams } from "../src/runtime/url.ts";

const ADDRESSES = [
  "https://image.example.org/t/p/w500/abc.jpg",
  "http://192.168.1.41:3010/api/auth/token?a=1&b=two%20words#top",
  "https://example.org",
  "https://example.org?x=1",
  "https://example.org/a?",
  "https://example.org/a#",
  "https://example.org/a?#",
  "https://example.org:443/a",
  "http://example.org:8080",
  "http://example.org:80",
  "https://Example.ORG/Path",
  "https://example.org/a/../b/./c",
  "https://example.org/a/%2E%2e/b",
  "https://example.org/.hidden",
  "https://example.org/a b?c d#e f",
  "https://example.org/é?é#é",
  "https://user:secret@example.org/a",
  "https://bücher.example/a",
  "https://xn--bcher-kva.example/a",
  "http://0x7f.1/a",
  "http://127.1/a",
  "http://010.0.0.1/a",
  "http://1.2.3.256/a",
  "http://example.1/a",
  "http://[::1]:80/a",
  "http://localhost:3000/a|b,c;d=(e)",
  "https://example.org:65536/a",
  "https://example.org:99999/",
  "https://a_b.example.org/x",
  "https://example.org./x",
  "https://example.org//x//y",
  "https://example.org/a'b?a'b#a'b",
  "https://example.org/{a}?{b}#`c",
  "  https://example.org/a\n",
  "https:/example.org/a",
  "https:\\\\example.org\\a",
  "magnet:?xt=urn:btih:abc&dn=A+Name",
  "app://example.org/manifest.json",
  "not an address",
  "",
  "/a/b",
];

const readParts = (url: URL | HostUrl | null) =>
  url && {
    href: url.href,
    origin: url.origin,
    protocol: url.protocol,
    username: url.username,
    password: url.password,
    host: url.host,
    hostname: url.hostname,
    port: url.port,
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
    text: String(url),
  };

test.each(ADDRESSES)("reads %j as the web does", (address) => {
  expect(readParts(HostUrl.parse(address))).toEqual(readParts(URL.parse(address)));
});

const BASES = [
  "https://example.org/a/b?c=1#d",
  "http://192.168.1.41:3010",
  "https://example.org/é/",
  "bad",
];

test.each(BASES)("reads an address from the base %j as the web does", (base) => {
  const texts = ["/x/y?z=1", "x", "../x", "?q=1", "#h", "//other.example/x", "", "/a/../b"];

  for (const text of [...texts, ...ADDRESSES]) {
    expect({ text, parts: readParts(HostUrl.parse(text, base)) }).toEqual({
      text,
      parts: readParts(URL.parse(text, base)),
    });
  }
});

const CHANGES = ["a=1&b=2", "#", "?a=1", "", "?", "a b", "é", "#a", "a#b", "??a"];

test.each(CHANGES)("changes the query and the hash to %j as the web does", (text) => {
  for (const address of ["https://example.org/a?x=1#y", "https://example.org/é"]) {
    const url = new URL(address);
    const hostUrl = new HostUrl(address);

    url.search = text;
    hostUrl.search = text;
    expect(readParts(hostUrl)).toEqual(readParts(url));
    url.hash = text;
    hostUrl.hash = text;
    expect(readParts(hostUrl)).toEqual(readParts(url));
  }
});

test.each(["127.0.0.1", "[::1]", "example.org", "Example.ORG", "a b", ""])(
  "changes the host name to %j as the web does",
  (hostname) => {
    for (const address of [
      "http://0.0.0.0:8080/a?x=1#y",
      "http://[::]:8080/a",
      "https://a.example",
    ]) {
      const url = new URL(address);
      const hostUrl = new HostUrl(address);

      url.hostname = hostname;
      hostUrl.hostname = hostname;
      expect(readParts(hostUrl)).toEqual(readParts(url));
    }
  },
);

test("changes the query of its address", () => {
  const url = new HostUrl("https://example.org/a?x=1&y=2&x=3#h");

  url.searchParams.set("x", "a b&c");
  url.searchParams.append("z", "é");
  url.searchParams.delete("y");

  expect(url.href).toBe("https://example.org/a?x=a+b%26c&z=%C3%A9#h");
});

const QUERIES = ["a=1&b=2&a=3", "?a=1", "a", "=1", "&&a==b&", "a+b=c%20d", "é=%C3%A9&~!'()*=-._"];

test.each(QUERIES)("reads the query %j as the web does", (query) => {
  const params = new URLSearchParams(query);
  const hostParams = new HostUrlSearchParams(query);

  expect([...hostParams]).toEqual([...params]);
  expect(hostParams.toString()).toBe(params.toString());
  expect(hostParams.getAll("a")).toEqual(params.getAll("a"));
  expect(hostParams.get("none")).toBeNull();
});

test("makes a query from an object and from pairs", () => {
  expect(new HostUrlSearchParams({ a: "1", b: "x y" }).toString()).toBe("a=1&b=x+y");
  expect(new HostUrlSearchParams([["a", "1"]]).toString()).toBe("a=1");
});
