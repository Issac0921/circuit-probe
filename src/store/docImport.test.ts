// 文档读取：docx 的 zip 解压 + 文字提取（Node 20 自带 DecompressionStream）
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { readDocument, docKind } from "./docImport";

function fakeFile(name: string, bytes: Uint8Array, type = ""): File {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new File([buf], name, { type });
}

describe("文档类型识别", () => {
  it("按扩展名/ MIME 分类", () => {
    expect(docKind(fakeFile("a.pdf", new Uint8Array(), "application/pdf"))).toBe("pdf");
    expect(docKind(fakeFile("a.docx", new Uint8Array()))).toBe("docx");
    expect(docKind(fakeFile("a.md", new Uint8Array(), "text/markdown"))).toBe("text");
    expect(docKind(fakeFile("a.png", new Uint8Array(), "image/png"))).toBe("image");
    expect(docKind(fakeFile("a.zip", new Uint8Array()))).toBe(null);
  });

  it("docx：解 zip 取 word/document.xml，抽出题干文字", async () => {
    const bytes = new Uint8Array(readFileSync("fixtures/sample_homework.docx"));
    const doc = await readDocument(fakeFile("作业.docx", bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"));
    expect(doc.kind).toBe("docx");
    expect(doc.text).toContain("静态工作点");
    expect(doc.text).toContain("Rb=470k");
    expect(doc.text.split("\n").length).toBeGreaterThanOrEqual(2);
  });

  it("txt / md：原样读出", async () => {
    const text = "1. 求 U_R2\n2. 求 I";
    const doc = await readDocument(fakeFile("题.md", new TextEncoder().encode(text), "text/markdown"));
    expect(doc.kind).toBe("text");
    expect(doc.text).toBe(text);
  });
});
