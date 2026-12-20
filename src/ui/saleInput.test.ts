import { expect, test } from "vitest";
import {
  formatSaleCentsInput,
  parseSalePercentageBasisPoints,
  parseSaleQuantity,
} from "./saleInput";

test.each([
  ["1", "1"],
  ["0002", "2"],
  ["9223372036854775807", "9223372036854775807"],
])("normalizes a positive whole quantity %s", (input, expected) => {
  expect(parseSaleQuantity(input)).toBe(expected);
});

test.each(["", "0", "-1", "1,0", "1.5", "9223372036854775808"])(
  "rejects invalid quantity %s",
  (input) => expect(parseSaleQuantity(input)).toBeNull(),
);

test.each([
  ["0", "0"],
  ["0,5", "50"],
  ["12,34", "1234"],
  ["100,00", "10000"],
])("converts a percent to integer basis points: %s", (input, expected) => {
  expect(parseSalePercentageBasisPoints(input)).toBe(expected);
});

test.each(["-1", "100,01", "1,234", "1.5", "", "999999999999999999"])(
  "rejects invalid percent %s",
  (input) => expect(parseSalePercentageBasisPoints(input)).toBeNull(),
);

test("formats a backend cent value as a decimal input without floating point", () => {
  expect(formatSaleCentsInput("0")).toBe("0,00");
  expect(formatSaleCentsInput("9223372036854775807")).toBe(
    "92233720368547758,07",
  );
});
