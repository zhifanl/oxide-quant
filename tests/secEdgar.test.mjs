import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyEquityOrEtfSector,
  decodeXmlEntities,
  extractXmlTag,
  inferInstitutionCategoryLabel,
  normalizeCompanyName,
  padCik,
  parse13fXmlTable,
} from "../cloudflare/secEdgar.mjs";

test("extractXmlTag prevents sshPrnamt/sshPrnamtType collisions and handles namespaces", () => {
  const block = `
    <ns1:nameOfIssuer>MCDONALD&apos;S &amp; CO</ns1:nameOfIssuer>
    <ns1:shrsOrPrnAmt>
      <ns1:sshPrnamtType>SH</ns1:sshPrnamtType>
      <ns1:sshPrnamt>1,234,500</ns1:sshPrnamt>
    </ns1:shrsOrPrnAmt>
  `;
  assert.equal(decodeXmlEntities(extractXmlTag(block, "nameOfIssuer")), "MCDONALD'S & CO");
  assert.equal(extractXmlTag(block, "sshPrnamt"), "1,234,500");
  assert.equal(extractXmlTag(block, "sshPrnamtType"), "SH");
});

test("parse13fXmlTable parses pre-2023 multiplier, comma numbers, options, and truncated close tag", () => {
  const xml = `<informationTable>
    <infoTable>
      <nameOfIssuer>APPLE INC</nameOfIssuer>
      <titleOfClass>COM</titleOfClass>
      <cusip>037833100</cusip>
      <value>1,500</value>
      <shrsOrPrnAmt><sshPrnamt>10,000</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt>
    </infoTable>
    <infoTable>
      <nameOfIssuer>NVIDIA CORP</nameOfIssuer>
      <titleOfClass>COM</titleOfClass>
      <cusip>67066G104</cusip>
      <value>250</value>
      <shrsOrPrnAmt><sshPrnamt>2,000</sshPrnamt></shrsOrPrnAmt>
      <putCall>Put</putCall>
    </infoTable>
    <infoTable>
      <nameOfIssuer>BERKSHIRE &apos;B&apos;</nameOfIssuer>
      <titleOfClass>CL B</titleOfClass>
      <cusip>084670702</cusip>
      <value>500</value>
      <shrsOrPrnAmt><sshPrnamt>1,000</sshPrnamt></shrsOrPrnAmt>
    </infoTable `;

  const book = parse13fXmlTable(xml, 1000);
  assert.equal(book.positions.length, 2);
  assert.equal(book.positions[0].issuer, "APPLE INC");
  assert.equal(book.positions[0].value, 1_500_000);
  assert.equal(book.positions[0].shares, 10_000);
  assert.equal(book.positions[1].issuer, "BERKSHIRE 'B'");
  assert.equal(book.positions[1].value, 500_000);
  assert.equal(book.putCount, 1);
  assert.equal(book.callCount, 0);
  assert.equal(book.options.length, 1);
  assert.equal(book.options[0].option_type, "PUT");
});

test("classifyEquityOrEtfSector recognizes CORPORATE BOND ETF typo fix and sectors", () => {
  assert.equal(
    classifyEquityOrEtfSector("iShares iBoxx Investment Grade Corporate Bond ETF", false, true, "NYSE").sector,
    "fixed_income_commodity"
  );
  assert.equal(
    classifyEquityOrEtfSector("Fidelity Contrafund", true, false, "MF").sector,
    "mutual_fund"
  );
  assert.equal(
    classifyEquityOrEtfSector("Taiwan Semiconductor Manufacturing Co Ltd", false, false, "NYSE").sector,
    "technology_semis"
  );
  assert.equal(padCik("1067983"), "0001067983");
  assert.equal(normalizeCompanyName("Berkshire Hathaway Inc. Cl B"), "BERKSHIRE HATHAWAY B");
  assert.equal(
    inferInstitutionCategoryLabel("California Public Employees Retirement System", "13F-HR"),
    "Pension / Sovereign Board"
  );
});
