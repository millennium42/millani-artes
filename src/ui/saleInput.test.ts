import { expect, test } from "vitest";
import {
  formatSaleCents,
  parsePercentBasisPoints,
  parseSaleDiscount,
  parseSaleDueAtMs,
  parseSaleQuantity,
  saleLineTotalCents,
} from "./saleInput";

test("normaliza quantidade inteira positiva dentro de i64", () => {
  expect(parseSaleQuantity("0002")).toBe("2");
  expect(parseSaleQuantity("0")).toBeNull();
  expect(parseSaleQuantity("1,5")).toBeNull();
  expect(parseSaleQuantity("9223372036854775808")).toBeNull();
});

test("converte percentual em pontos-base sem arredondamento decimal", () => {
  expect(parsePercentBasisPoints("0,01")).toBe("1");
  expect(parsePercentBasisPoints("12,5")).toBe("1250");
  expect(parsePercentBasisPoints("100,00")).toBe("10000");
  for (const value of ["100,01", "1,234", "-1", "1.5", ""]) {
    expect(parsePercentBasisPoints(value)).toBeNull();
  }
});

test("calcula desconto monetário e percentual em centavos inteiros", () => {
  expect(parseSaleDiscount("amount", "1,25")).toEqual({
    type: "amount",
    amountCents: "125",
  });
  expect(
    saleLineTotalCents("2", "1000", { type: "amount", amountCents: "125" }),
  ).toBe("1875");
  expect(
    saleLineTotalCents("1", "50", { type: "percent", basisPoints: "100" }),
  ).toBe("49");
  expect(
    saleLineTotalCents("1", "50", { type: "amount", amountCents: "51" }),
  ).toBe(null);
  expect(
    saleLineTotalCents("9223372036854775807", "2", {
      type: "amount",
      amountCents: "0",
    }),
  ).toBeNull();
});

test("converte data e hora local para instante Unix e rejeita data impossível", () => {
  expect(parseSaleDueAtMs("2026-02-03T14:05")).toBe(
    String(new Date(2026, 1, 3, 14, 5).getTime()),
  );
  for (const value of ["2026-02-30T14:05", "2026-02-03", "2026-02-03T25:05"]) {
    expect(parseSaleDueAtMs(value)).toBeNull();
  }
});

test("formata montante maior que a precisão segura do JavaScript", () => {
  expect(formatSaleCents("9007199254740993")).toBe("90071992547409,93");
});
