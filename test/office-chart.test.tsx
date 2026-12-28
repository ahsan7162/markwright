import { render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { Chart, readChart, shownNumber, type ChartData } from "../files/office/chart";
import { OfficePackage, parseXml } from "../files/office/package";

const colorOf = (el: Element) => `#${el.firstElementChild!.getAttribute("val")}`;
const draw = (data: ChartData) => render(<Chart data={data} width={400} height={300} palette={["#111111", "#222222"]} />).container.querySelector("svg")!;

it("reads the chart python-pptx wrote", () => {
  const file = new OfficePackage(readFileSync("test/office/python-pptx.pptx").toString("base64"));
  const data = readChart(file.xml("ppt/charts/chart1.xml"), colorOf);
  expect(data.kind).toMatch(/column|bar|line|pie/);
  expect(data.series[0]!.valuesRef).toMatch(/Sheet1!\$B/);
  expect(data.series[0]!.values.every((value) => typeof value === "number")).toBe(true);
  expect(draw(data).querySelectorAll("rect, path, circle").length).toBeGreaterThan(data.series[0]!.values.length - 1);
});

const ser = (i: number, values: (number | null)[], more = "") => `<c:ser><c:idx val="${i}"/><c:tx><c:strRef><c:f>S!$${i}$1</c:f><c:strCache><c:pt idx="0"><c:v>S${i}</c:v></c:pt></c:strCache></c:strRef></c:tx>${more}<c:cat><c:strRef><c:f>S!$A$2:$A$4</c:f><c:strCache><c:pt idx="0"><c:v>a</c:v></c:pt><c:pt idx="1"><c:v>b</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>S!$B$2:$B$4</c:f><c:numCache><c:formatCode>0.0</c:formatCode><c:ptCount val="${values.length}"/>${values.map((value, at) => (value === null ? "" : `<c:pt idx="${at}"><c:v>${value}</c:v></c:pt>`)).join("")}</c:numCache></c:numRef></c:val></c:ser>`;
const chart = (plot: string, rest = "") => readChart(parseXml(`<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:plotArea>${plot}</c:plotArea>${rest}</c:chart></c:chartSpace>`), colorOf);

it("draws each kind, with gaps, stacks and colours of its own", () => {
  const color = '<c:spPr><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></c:spPr>';
  const stacked = chart(`<c:barChart><c:barDir val="bar"/><c:grouping val="stacked"/>${ser(0, [1, null, 3], color)}${ser(1, [2, -2, 1])}</c:barChart>`, '<c:legend><c:legendPos val="b"/></c:legend>');
  expect(stacked).toMatchObject({ kind: "bar", grouping: "stacked", legend: "b", format: "0.0" });
  expect(stacked.series[0]).toMatchObject({ name: "S0", color: "#FF0000", values: [1, null, 3], categories: ["a", "b"] });
  const bars = Array.from(draw(stacked).querySelectorAll("rect")).filter((rect) => rect.querySelector("title"));
  expect(bars).toHaveLength(5);
  const both = chart(`<c:barChart><c:barDir val="col"/>${ser(0, [1, 2, 3])}<c:axId val="1"/></c:barChart><c:lineChart>${ser(1, [100, 200, 300])}<c:axId val="2"/></c:lineChart><c:valAx><c:axId val="1"/></c:valAx><c:valAx><c:axId val="2"/></c:valAx>`);
  expect(both.series[1]).toMatchObject({ kind: "line", second: true });
  expect(draw(both).querySelectorAll("circle")).toHaveLength(3);
  expect(draw(chart(`<c:pieChart>${ser(0, [1, 0, 3])}</c:pieChart>`)).querySelectorAll("path")).toHaveLength(2);
  expect(draw(chart(`<c:doughnutChart>${ser(0, [5])}</c:doughnutChart>`)).querySelector("path")!.getAttribute("d")).not.toContain("NaN");
  expect(draw(chart("<c:radarChart/>")).textContent).toContain("Chart");
});

it("never writes NaN, whatever the values are", () => {
  for (const kind of ["barChart", "lineChart", "areaChart", "scatterChart"]) for (const values of [[0], [0, 0], [-5, -5], [null, 1], [1e300, -1e300], []]) expect(draw(chart(`<c:${kind}>${ser(0, values)}</c:${kind}>`)).outerHTML, `${kind} ${values}`).not.toMatch(/NaN|Infinity/);
});

it("shows numbers in the format of the file", () => {
  expect(shownNumber(1234.5, "#,##0.00")).toBe("1,234.50");
  expect(shownNumber(0.256, "0.0%")).toBe("25.6%");
  expect(shownNumber(-3, '"$"#,##0')).toBe("-$3");
  expect(shownNumber(45292, "d-mmm-yy")).toBe("1 Jan 2024");
  expect(shownNumber(0.1 + 0.2, "General")).toBe("0.3");
});
