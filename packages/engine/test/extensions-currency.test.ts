import { describe, expect, test } from "bun:test";
import { currencyOfZone, regionOfZone } from "../src/extensions/currency";

/** A workspace's money where a field names none (ADR 0275 §6): its time zone's country's, from the runtime's zones. */
describe("currencyOfZone", () => {
  test("a zone's country's everyday money", () => {
    expect(currencyOfZone("America/Sao_Paulo")).toBe("BRL");
    expect(currencyOfZone("America/Manaus")).toBe("BRL");
    expect(currencyOfZone("Europe/Lisbon")).toBe("EUR");
    expect(currencyOfZone("Atlantic/Azores")).toBe("EUR");
    expect(currencyOfZone("Europe/Sofia")).toBe("EUR");
    expect(currencyOfZone("Europe/London")).toBe("GBP");
    expect(currencyOfZone("America/New_York")).toBe("USD");
    expect(currencyOfZone("America/Mexico_City")).toBe("MXN");
    expect(currencyOfZone("Asia/Tokyo")).toBe("JPY");
    expect(currencyOfZone("Australia/Sydney")).toBe("AUD");
  });

  test("a renamed zone by either name", () => {
    expect(currencyOfZone("Asia/Kolkata")).toBe("INR");
    expect(currencyOfZone("Asia/Calcutta")).toBe("INR");
    expect(currencyOfZone("America/Argentina/Buenos_Aires")).toBe("ARS");
    expect(currencyOfZone("America/Buenos_Aires")).toBe("ARS");
    expect(currencyOfZone("Europe/Kyiv")).toBe("UAH");
    expect(currencyOfZone("Europe/Kiev")).toBe("UAH");
  });

  test("no country, or none known: USD", () => {
    expect(currencyOfZone("UTC")).toBe("USD");
    expect(currencyOfZone("Etc/GMT+3")).toBe("USD");
    expect(currencyOfZone("Not/AZone")).toBe("USD");
    expect(currencyOfZone(null)).toBe("USD");
  });

  test("every zone of a country the runtime names is placed in one: none falls to USD unnoticed", () => {
    const unplaced = Intl.supportedValuesOf("timeZone").filter(
      (zone) => !/^(?:Etc|UTC|GMT|Antarctica)\b/.test(zone) && regionOfZone(zone) === null,
    );
    expect(unplaced).toEqual([]);
    expect(regionOfZone("America/Sao_Paulo")).toBe("BR");
    expect(regionOfZone("UTC")).toBeNull();
  });
});
