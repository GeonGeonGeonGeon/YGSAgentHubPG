// 서버 로그(data/server.log) 회전. 숨겨 실행할 때 서버를 띄우기 직전에만 실행 (start.bat hidden, restart-server.js)
// 실행 중인 서버는 이 파일을 열어 둔 채(start.bat 의 >> 재지정) 쓰므로, 도중에 자르거나 옮기면 빈 구간이 생기거나 실패함
// 마지막 기록 날짜가 오늘이 아니거나 크기가 MAX_BYTES 를 넘으면 data/logs/server-<마지막 기록 날짜>[-n].log 로 옮김
// 보관본은 KEEP_DAYS 일이 지나거나 합계가 KEEP_TOTAL_BYTES 를 넘으면 오래된 것부터 지움. 실패해도 서버 시작은 막지 않음
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_BYTES = 5 * 1024 * 1024;
const KEEP_DAYS = 14;
const KEEP_TOTAL_BYTES = 100 * 1024 * 1024;
const RENAME_ATTEMPTS = 5;
const RENAME_RETRY_MS = 300;
const ARCHIVE_NAME = /^server-(\d{4}-\d{2}-\d{2})(?:-\d+)?\.log$/;

const dayOf = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export function rotateServerLog(dataDir, now = new Date()) {
  const logFile = path.join(dataDir, 'server.log');
  const archiveDir = path.join(dataDir, 'logs');
  let stat;
  try {
    stat = fs.statSync(logFile);
  } catch {
    stat = null;
  }
  if (stat && stat.size > 0 && (dayOf(stat.mtime) !== dayOf(now) || stat.size > MAX_BYTES)) {
    try {
      fs.mkdirSync(archiveDir, { recursive: true });
      const day = dayOf(stat.mtime);
      let target = path.join(archiveDir, `server-${day}.log`);
      for (let index = 1; fs.existsSync(target); index += 1) target = path.join(archiveDir, `server-${day}-${index}.log`);
      // 재시작 직후에는 이전 서버를 띄운 npm·cmd 가 아직 파일을 놓지 않았을 수 있어 잠깐씩 다시 시도
      for (let attempt = 1; ; attempt += 1) {
        try {
          fs.renameSync(logFile, target);
          break;
        } catch (error) {
          if (attempt >= RENAME_ATTEMPTS || !['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_RETRY_MS);
        }
      }
    } catch (error) {
      console.error(`서버 로그 회전 실패: ${error.message}`);
    }
  }
  try {
    pruneArchives(archiveDir, now);
  } catch (error) {
    console.error(`서버 로그 보관본 정리 실패: ${error.message}`);
  }
}

function pruneArchives(archiveDir, now) {
  let names;
  try {
    names = fs.readdirSync(archiveDir);
  } catch {
    return;
  }
  const cutoff = dayOf(new Date(now.getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000));
  // 새것부터 합계를 세어 한도를 넘는 오래된 보관본을 지움
  const archives = names
    .map((name) => ({ name, day: ARCHIVE_NAME.exec(name)?.[1] }))
    .filter((archive) => archive.day)
    .map((archive) => ({ ...archive, file: path.join(archiveDir, archive.name), stat: fs.statSync(path.join(archiveDir, archive.name)) }))
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  let total = 0;
  for (const archive of archives) {
    total += archive.stat.size;
    if (archive.day >= cutoff && total <= KEEP_TOTAL_BYTES) continue;
    try {
      fs.rmSync(archive.file, { force: true });
    } catch {
      // 다른 프로그램이 연 보관본은 다음 회전 때 다시 시도
    }
  }
}

// start.bat 에서 직접 실행: node scripts/rotate-log.js
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  rotateServerLog(fileURLToPath(new URL('../data', import.meta.url)));
}
