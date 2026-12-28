import assert from "node:assert/strict";
import test from "node:test";
import { createPageStyles, inlineStyles, requiredClasses } from "../scripts/inline-css.mjs";

const css = [
  "/*! banner {} */@layer theme,utilities;",
  '@layer theme{:root,:host{--font-sans:"Inter","A;}{";}}',
  "@layer utilities{.p-4{padding:1rem}.mt-1\\.5{margin-top:.375rem}.text-\\[\\#111418\\]{color:#111418}",
  ".hover\\:underline:hover{text-decoration:underline}.group-hover\\:text-x:is(:where(.group):hover *){color:red}",
  ":where(.space-y-5>:not(:last-child)){margin-bottom:1rem}.a:not(.b){top:0}.x,.y{left:0}",
  "@media (min-width:40rem){.sm\\:p-6{padding:1.5rem}.sm\\:hidden{display:none}}@supports (color:red){.unused{color:red}}}",
  '@font-face{font-family:Inter;src:url("/fonts/a.woff2")}a[href=".q"]{color:blue}@keyframes spin{to{rotate:1turn}}.site-nav a{top:1px}',
].join("");

test("a page gets the rules it can use, in order, and no others", () => {
  const styles = createPageStyles(css);
  const out = styles('<p class="p-4 mt-1.5 text-[#111418] hover:underline a y">x</p><a class="sm:p-6 space-y-5 group group-hover:text-x">y</a>');
  assert.equal(
    out,
    [
      "/*! banner {} */@layer theme,utilities;",
      '@layer theme{:root,:host{--font-sans:"Inter","A;}{";}}',
      "@layer utilities{.p-4{padding:1rem}.mt-1\\.5{margin-top:.375rem}.text-\\[\\#111418\\]{color:#111418}",
      ".hover\\:underline:hover{text-decoration:underline}.group-hover\\:text-x:is(:where(.group):hover *){color:red}",
      ":where(.space-y-5>:not(:last-child)){margin-bottom:1rem}.a:not(.b){top:0}.y{left:0}",
      "@media (min-width:40rem){.sm\\:p-6{padding:1.5rem}}}",
      '@font-face{font-family:Inter;src:url("/fonts/a.woff2")}a[href=".q"]{color:blue}@keyframes spin{to{rotate:1turn}}',
    ].join("")
  );
});

test("classes set by a script in the page and escaped attribute values count as used", () => {
  const styles = createPageStyles(".on{top:0}.\\[\\&\\>p\\]\\:x>p{top:1px}.off{top:2px}");
  assert.equal(styles('<b class="[&amp;&gt;p]:x"></b><script>el.classList.add("on")</script>'), ".on{top:0}.\\[\\&\\>p\\]\\:x>p{top:1px}");
});

test("required classes leave out negated and optional ones", () => {
  assert.deepEqual(requiredClasses(".a .b\\:c:hover:not(.d):is(.e,.f)>[data-x='.g']"), ["a", "b:c"]);
  assert.deepEqual(requiredClasses(".w-1\\/2:where(.h *)"), ["w-1/2", "h"]);
});

test("the stylesheet link becomes a style element", () => {
  const html = '<link rel="icon" href="/x.svg" /><link rel="stylesheet" crossorigin href="/assets/index-a.css"><p>x</p>';
  assert.equal(inlineStyles(html, "/assets/index-a.css", ".a{b:c}"), '<link rel="icon" href="/x.svg" /><style>.a{b:c}</style><p>x</p>');
  assert.throws(() => inlineStyles("<p>x</p>", "/assets/index-a.css", ""), /Cannot find/);
});
