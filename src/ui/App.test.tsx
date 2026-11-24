import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import App from "./App";

test("apresenta a marca no heading do conteúdo principal", () => {
  const markup = renderToStaticMarkup(<App />);

  expect(markup.match(/<header>/g)).toHaveLength(1);
  expect(markup).toMatch(
    /^<a class="skip-link" href="#main-content">.*<\/a><header>.*<\/header><main id="main-content" tabindex="-1">.*<h1>Millani Artes<\/h1>.*<\/main>$/,
  );
  expect(markup).toContain("Aplicativo local em construção.");
});

test("permite saltar o cabeçalho e focar o conteúdo principal", () => {
  const markup = renderToStaticMarkup(<App />);

  expect(markup.match(/class="skip-link"/g) ?? []).toHaveLength(1);
  expect(markup.match(/<main\b/g) ?? []).toHaveLength(1);
  expect(markup.match(/id="main-content"/g) ?? []).toHaveLength(1);
  expect(markup).toMatch(
    /^<a class="skip-link" href="#main-content">Pular para o conteúdo principal<\/a><header>Millani Artes<\/header><main id="main-content" tabindex="-1">/,
  );
});
