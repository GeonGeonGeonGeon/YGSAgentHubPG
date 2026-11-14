// Express 4 는 async 핸들러의 reject 를 잡지 않아, 라우트 하나의 예외가 서버 프로세스를 통째로 죽임.
// 라우트 등록 함수를 감싸 reject 를 next(err) 로 넘기고, apiErrorHandler 가 500 으로 응답함
export function catchAsyncRoutes(app) {
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    const register = app[method].bind(app);
    app[method] = (routePath, ...handlers) => (handlers.length
      ? register(routePath, ...handlers.map((handler) => (typeof handler === 'function' && handler.length < 4
        ? (req, res, next) => Promise.resolve().then(() => handler(req, res, next)).catch(next)
        : handler)))
      : register(routePath)); // app.get('설정 이름') 은 설정 조회
  }
}

// 모든 라우트 뒤에 등록
export function apiErrorHandler(error, req, res, next) {
  console.error(`[API 오류] ${req.method} ${req.originalUrl}`, error);
  if (res.headersSent) return next(error);
  res.status(error.status ?? error.statusCode ?? 500).json({ error: `서버 오류: ${error.message}` });
}
