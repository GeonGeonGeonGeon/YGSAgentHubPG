import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

// 첨부한 오피스 문서(xlsx·docx·pptx)를 텍스트·그림 파일로 풀어 둠.
// Claude 실행은 Bash 가 없고 Read 도구는 zip 형식 문서를 열지 못해, 서버가 업로드 때 대신 풀어 줌
export const OFFICE_EXTENSIONS = ['.xlsx', '.xlsm', '.docx', '.pptx'];

const inflateRaw = promisify(zlib.inflateRaw);
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
// zip 끝 레코드(22바이트) + 최대 주석 길이
const EOCD_SEARCH_BYTES = 22 + 0xffff;
const MEDIA_PATTERN = /^(xl|word|ppt)\/media\/[^/]+$/;

// 파일 전체를 메모리에 올리지 않고 중앙 디렉터리만 읽은 뒤 필요한 항목만 꺼냄 (zip64 미지원, 업로드 한도 1GB 라 충분)
async function openZip(filePath) {
  const handle = await fs.open(filePath, 'r');
  const readAt = async (position, length) => {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    return buffer.subarray(0, bytesRead);
  };
  try {
    const { size } = await handle.stat();
    const tailStart = Math.max(0, size - EOCD_SEARCH_BYTES);
    const tail = await readAt(tailStart, size - tailStart);
    let eocd = -1;
    for (let index = tail.length - 22; index >= 0; index -= 1) {
      if (tail.readUInt32LE(index) === EOCD_SIGNATURE) {
        eocd = index;
        break;
      }
    }
    if (eocd < 0) throw new Error('zip 형식이 아님');
    const count = tail.readUInt16LE(eocd + 10);
    const directoryOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || directoryOffset === 0xffffffff) throw new Error('zip64 형식은 지원하지 않음');
    const directory = await readAt(directoryOffset, tail.readUInt32LE(eocd + 12));
    const entries = new Map();
    for (let cursor = 0, index = 0; index < count && cursor + 46 <= directory.length && directory.readUInt32LE(cursor) === CENTRAL_SIGNATURE; index += 1) {
      const nameLength = directory.readUInt16LE(cursor + 28);
      const name = directory.toString('utf8', cursor + 46, cursor + 46 + nameLength);
      entries.set(name, { method: directory.readUInt16LE(cursor + 10), compressedSize: directory.readUInt32LE(cursor + 20), localOffset: directory.readUInt32LE(cursor + 42) });
      cursor += 46 + nameLength + directory.readUInt16LE(cursor + 30) + directory.readUInt16LE(cursor + 32);
    }
    const read = async (name) => {
      const entry = entries.get(name);
      if (!entry) return null;
      const local = await readAt(entry.localOffset, 30);
      if (local.length < 30 || local.readUInt32LE(0) !== LOCAL_SIGNATURE) throw new Error(`zip 항목 손상: ${name}`);
      const data = await readAt(entry.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28), entry.compressedSize);
      if (entry.method === 0) return data;
      if (entry.method === 8) return inflateRaw(data);
      throw new Error(`지원하지 않는 압축 방식 ${entry.method}: ${name}`);
    };
    return { names: [...entries.keys()], read, readText: async (name) => (await read(name))?.toString('utf8') ?? null, close: () => handle.close() };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

const XML_ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decodeXml = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (match, code) => {
  if (code[0] !== '#') return XML_ENTITIES[code.toLowerCase()];
  return String.fromCodePoint(code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
});
const attribute = (tag, name) => decodeXml(tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? '');
// 이름이 tag 인 요소의 글자를 모두 이어 붙임 (<t> 는 <tab> 등과 구분)
const textOf = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, 'g'))].map(([, text]) => decodeXml(text)).join('');
const columnName = (index) => {
  let name = '';
  for (let number = index + 1; number > 0; number = Math.floor((number - 1) / 26)) name = String.fromCharCode(65 + ((number - 1) % 26)) + name;
  return name;
};
const safeFileName = (name) => name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 60) || 'sheet';
const mediaPath = (target) => (target ? `media/${path.posix.basename(target)}` : '?');
const resolvePart = (fromPart, target) => (target.startsWith('/') ? target.slice(1) : path.posix.normalize(path.posix.join(path.posix.dirname(fromPart), target)));

// 부품(part) 의 관계 파일: Id → { type, target(zip 안 경로) }
async function relationships(zip, partName) {
  const xml = await zip.readText(path.posix.join(path.posix.dirname(partName), '_rels', `${path.posix.basename(partName)}.rels`));
  const map = new Map();
  for (const [tag] of xml?.matchAll(/<Relationship\b[^>]*>/g) ?? []) {
    const target = attribute(tag, 'Target');
    map.set(attribute(tag, 'Id'), { type: attribute(tag, 'Type'), target: attribute(tag, 'TargetMode') === 'External' ? target : resolvePart(partName, target) });
  }
  return map;
}

// DrawingML(도형·슬라이드) 글자. 문단마다 한 줄, 그림은 [그림 media/…] 줄
const DRAWING_TOKENS = /<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>|r:embed="([^"]*)"|<a:br\b[^>]*>|<\/a:p>/g;
function drawingLines(xml, rels) {
  let text = '';
  for (const [, value, embed] of xml.matchAll(DRAWING_TOKENS)) {
    if (value !== undefined) text += decodeXml(value);
    else if (embed !== undefined) text += `\n[그림 ${mediaPath(rels.get(embed)?.target)}]\n`;
    else text += '\n';
  }
  return text.split('\n').map((line) => line.trim()).filter(Boolean);
}

function sheetRows(xml, sharedStrings) {
  const lines = [];
  for (const [, rowAttributes, rowBody = ''] of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const cells = [];
    let position = 0;
    for (const [, cellAttributes, cellBody = ''] of rowBody.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const column = attribute(cellAttributes, 'r').replace(/\d+/g, '') || columnName(position);
      position += 1;
      const type = attribute(cellAttributes, 't');
      const raw = cellBody.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const value = type === 'inlineStr' ? textOf(cellBody.replace(/<rPh\b[\s\S]*?<\/rPh>/g, ''), 't')
        : raw === undefined ? ''
        : type === 's' ? sharedStrings[Number(raw)] ?? ''
        : type === 'b' ? (raw === '1' ? 'TRUE' : 'FALSE')
        : decodeXml(raw);
      if (value.trim()) cells.push(`${column}: ${value.replace(/\r?\n/g, ' ⏎ ')}`);
    }
    if (cells.length) lines.push(`[${attribute(rowAttributes, 'r') || lines.length + 1}] ${cells.join(' | ')}`);
  }
  return lines;
}

// 시트에 얹힌 그림·도형(텍스트 상자)을 왼쪽 위 셀 위치와 함께
async function sheetDrawings(zip, sheetPart) {
  const lines = [];
  for (const { type, target } of (await relationships(zip, sheetPart)).values()) {
    if (!type.endsWith('/drawing')) continue;
    const xml = await zip.readText(target);
    if (!xml) continue;
    const rels = await relationships(zip, target);
    for (const [anchor] of xml.matchAll(/<xdr:(twoCellAnchor|oneCellAnchor|absoluteAnchor)\b[\s\S]*?<\/xdr:\1>/g)) {
      const from = anchor.match(/<xdr:from>\s*<xdr:col>(\d+)<\/xdr:col>[\s\S]*?<xdr:row>(\d+)<\/xdr:row>/);
      const content = drawingLines(anchor, rels);
      if (content.length) lines.push(`[${from ? `${columnName(Number(from[1]))}${Number(from[2]) + 1}` : '위치 미상'}] ${content.join(' / ')}`);
    }
  }
  return lines.length ? ['', '## 그림·도형 (왼쪽 위 셀 기준)', ...lines] : [];
}

async function extractWorkbook(zip, outputDir) {
  const workbookPart = 'xl/workbook.xml';
  const workbook = await zip.readText(workbookPart);
  if (!workbook) throw new Error('xl/workbook.xml 없음');
  const workbookRels = await relationships(zip, workbookPart);
  const sharedXml = await zip.readText('xl/sharedStrings.xml') ?? '';
  // 일본어 읽기(rPh) 는 본문이 아니라 제외
  const sharedStrings = [...sharedXml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map(([, item = '']) => textOf(item.replace(/<rPh\b[\s\S]*?<\/rPh>/g, ''), 't'));
  const files = [];
  for (const [index, [tag]] of [...workbook.matchAll(/<sheet\b[^>]*>/g)].entries()) {
    const name = attribute(tag, 'name');
    const part = workbookRels.get(attribute(tag, 'r:id'))?.target;
    const xml = part && await zip.readText(part);
    if (!xml) continue;
    const state = attribute(tag, 'state');
    const lines = [`# 시트 ${index + 1}: ${name}${state && state !== 'visible' ? ` (${state})` : ''}`, '형식: [행 번호] 열: 값 | 열: 값 (빈 셀 생략, 줄바꿈은 ⏎, 날짜는 엑셀 일련번호)', ''];
    lines.push(...sheetRows(xml, sharedStrings), ...await sheetDrawings(zip, part));
    const fileName = `sheet${String(index + 1).padStart(2, '0')}_${safeFileName(name)}.txt`;
    await fs.writeFile(path.join(outputDir, fileName), `${lines.join('\n')}\n`);
    files.push(fileName);
  }
  return files;
}

// 표 칸은 ' | ', 행은 줄바꿈. 칸 안의 문단은 공백으로 이어 한 행이 한 줄이 되게 함
const WORD_TOKENS = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|r:embed="([^"]*)"|<w:tab\/>|<w:br\b[^>]*\/>|<w:tc\b[^>]*>|<\/w:tc>|<\/w:tr>|<\/w:p>/g;
async function extractWord(zip, outputDir) {
  const documentPart = 'word/document.xml';
  const xml = await zip.readText(documentPart);
  if (!xml) throw new Error('word/document.xml 없음');
  const rels = await relationships(zip, documentPart);
  let text = '';
  let cellDepth = 0;
  for (const [token, value, embed] of xml.matchAll(WORD_TOKENS)) {
    if (value !== undefined) text += decodeXml(value);
    else if (embed !== undefined) text += `[그림 ${mediaPath(rels.get(embed)?.target)}]`;
    else if (token === '<w:tab/>') text += '\t';
    else if (token.startsWith('<w:br')) text += '\n';
    else if (token.startsWith('<w:tc')) cellDepth += 1;
    else if (token === '</w:tc>') {
      cellDepth = Math.max(0, cellDepth - 1);
      text += ' | ';
    } else if (token === '</w:tr>') text += '\n';
    else text += cellDepth > 0 ? ' ' : '\n';
  }
  await fs.writeFile(path.join(outputDir, 'document.txt'), `${text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()}\n`);
  return ['document.txt'];
}

async function extractSlides(zip, outputDir) {
  const presentationPart = 'ppt/presentation.xml';
  const presentation = await zip.readText(presentationPart);
  if (!presentation) throw new Error('ppt/presentation.xml 없음');
  const presentationRels = await relationships(zip, presentationPart);
  const slideParts = [...presentation.matchAll(/<p:sldId\b[^>]*>/g)].map(([tag]) => presentationRels.get(attribute(tag, 'r:id'))?.target).filter(Boolean);
  const sections = [];
  for (const [index, part] of slideParts.entries()) {
    const xml = await zip.readText(part);
    if (xml) sections.push(`## 슬라이드 ${index + 1}\n${drawingLines(xml, await relationships(zip, part)).join('\n')}`);
  }
  await fs.writeFile(path.join(outputDir, 'slides.txt'), `${sections.join('\n\n')}\n`);
  return ['slides.txt'];
}

// 결과 폴더: <원본 경로>.extracted/ (텍스트 파일 + media/ 그림). 오피스 문서가 아니면 null
export async function extractOfficeFile(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (!OFFICE_EXTENSIONS.includes(extension)) return null;
  const outputDir = `${filePath}.extracted`;
  const zip = await openZip(filePath);
  try {
    await fs.mkdir(outputDir, { recursive: true });
    const files = extension === '.docx' ? await extractWord(zip, outputDir)
      : extension === '.pptx' ? await extractSlides(zip, outputDir)
      : await extractWorkbook(zip, outputDir);
    const mediaNames = zip.names.filter((name) => MEDIA_PATTERN.test(name));
    if (mediaNames.length) await fs.mkdir(path.join(outputDir, 'media'), { recursive: true });
    for (const name of mediaNames) await fs.writeFile(path.join(outputDir, 'media', path.posix.basename(name)), await zip.read(name));
    return { dir: outputDir, files, images: mediaNames.length };
  } catch (error) {
    await fs.rm(outputDir, { recursive: true, force: true });
    throw error;
  } finally {
    await zip.close();
  }
}
