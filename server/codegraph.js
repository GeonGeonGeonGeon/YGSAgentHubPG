// Claude 실행에 코드그래프(@colbymchenry/codegraph) 심볼 색인 MCP 를 붙임 (허브 관리 대화·일반 작업). 색인(.codegraph/)이 없으면 붙이지 않음
// 허브 대화는 사용자 MCP 를 싣지 않으므로(--strict-mcp-config) 이 MCP 만 --mcp-config 로 더하고, 시스템 지도 점검 명령도 허용
import fs from 'node:fs';
import path from 'node:path';

const CODEGRAPH_MCP_NAME = 'codegraph';
// 기본 explore 외에 심볼 조회·호출 관계·영향 범위 도구도 켬
const CODEGRAPH_MCP_TOOLS = 'explore,node,search,callers,callees,impact';
// 비대화 실행은 도구 사용을 묻지 못하고 거부하므로 사전 허용. mcp__<서버> 는 그 서버의 모든 도구
const CODEGRAPH_ALLOWED_TOOLS = [`mcp__${CODEGRAPH_MCP_NAME}`];
// 서브에이전트 tools 에 넣을 개별 도구 이름 (mcp__codegraph__codegraph_explore 등)
export const CODEGRAPH_TOOLS = CODEGRAPH_MCP_TOOLS.split(',').map((name) => `mcp__${CODEGRAPH_MCP_NAME}__codegraph_${name}`);
const TASK_GUIDE = '## 코드그래프\n이 작업 폴더에는 codegraph 심볼 색인이 있습니다. 심볼 정의·호출처·영향 범위는 Grep·Read 전에 codegraph 도구(codegraph_explore 등)로 먼저 찾고, 범위를 좁힌 뒤 필요한 줄만 읽으세요.';
// 지도 점검(scripts/map-check.js)은 docs/maps 의 지도와 .state.json 만 읽고 고침. 안내서 색인(scripts/doc-index.js)은 docs/guide 를 읽기만 함
// 문법 검사(node --check)는 파일을 실행하지 않고 구문만 봄. node --test 는 테스트 파일 코드를 실행하지만, 허브 Claude 는 이미 server·훅 코드를
// 고칠 수 있어 위험이 늘지 않음 (접두사 규칙이 경로 앞부분까지 맞는지 불확실해 경로로 좁히지 않고, 지시문으로 server/ 테스트만 쓰게 함)
const MAP_CHECK_ALLOWED_TOOLS = ['Bash(node scripts/map-check.js:*)', 'Bash(node scripts/doc-index.js:*)', 'Bash(node --check:*)', 'Bash(node --test:*)'];

export const hasCodegraphIndex = (dir) => Boolean(dir) && fs.existsSync(path.join(dir, '.codegraph'));

export function codegraphMcpConfig(dir) {
  if (!hasCodegraphIndex(dir)) return null;
  // Windows 의 npm 전역 명령은 .cmd 라 cmd /c 로 띄움
  const isWindows = process.platform === 'win32';
  return {
    mcpServers: {
      [CODEGRAPH_MCP_NAME]: {
        type: 'stdio',
        command: isWindows ? 'cmd' : 'codegraph',
        args: isWindows ? ['/c', 'codegraph', 'serve', '--mcp'] : ['serve', '--mcp'],
        env: { CODEGRAPH_MCP_TOOLS },
      },
    },
  };
}

// hubRunOptions 에 합칠 Claude 실행 옵션 { mcpConfig?, mcpTools?, allowedTools }
export function hubCodeToolOptions(dir) {
  const mcpConfig = codegraphMcpConfig(dir);
  return {
    ...(mcpConfig && { mcpConfig, mcpTools: CODEGRAPH_ALLOWED_TOOLS }),
    allowedTools: MAP_CHECK_ALLOWED_TOOLS,
  };
}

// 일반 작업 Claude 용 { mcpConfig, mcpTools, text } 또는 null. text 는 시스템 지시문에 붙일 사용 안내
// dir 은 작업 폴더. 독립 작업 공간 작업은 호출 쪽에서 null 로 넘김 (원래 폴더 색인이 잡혀 원본 파일을 고치게 될 수 있음)
export function taskCodegraphOptions(dir) {
  const mcpConfig = codegraphMcpConfig(dir);
  return mcpConfig && { mcpConfig, mcpTools: CODEGRAPH_ALLOWED_TOOLS, text: TASK_GUIDE };
}
