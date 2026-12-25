const CACHE_NAME = 'samathi-clock-v2.09';
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './apple-touch-icon.png',
  './bell-v2.mp3',
  './bounce-v2.mp3',
  './walk-start.mp3',
  './walk-end.mp3',
  './sit-start.mp3',
  './sit-end.mp3',
  './silence.mp3',
  './shorts.html',
  './narak.html',
  './sukjai.html',
  './sawasdee.html',
  './ajariyawat.html',
  './vituntasa.html',
  './library.html',
  './moradok.html',
  './vidisa76m.html',
  './js/NoSleep.min.js',
  './js/profiles.js',
  './js/audio.js',
  './js/engine.js',
  './js/tv.js',
  './js/backlink.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        console.log('Opened cache');
        // Deliberately not caught: if any asset fails to download the install must
        // fail, so the previous worker and its complete cache stay in charge.
        return cache.addAll(STATIC_ASSETS);
      })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          if (cacheName !== CACHE_NAME) {
            console.log('Deleting old cache:', cacheName);
            return caches.delete(cacheName);
          }
        })
      );
    }).then(() => {
      // Notify all open tabs that a new version is active
      return self.clients.matchAll();
    }).then((clients) => {
      clients.forEach((client) => {
        client.postMessage({ type: 'SW_UPDATED', version: CACHE_NAME });
      });
    })
  );
  self.clients.claim();
});

// Cloudflare Pages ตอบ /index.html, /shorts.html, /ajariyawat.html, /vituntasa.html /library.html และ /moradok.html ด้วย 308 ไปยัง URL ที่ไม่มี .html แคชจึงเก็บ response ที่ redirected
// ถ้าส่ง response แบบนี้ตอบการเปิดหน้า (navigate) เบราว์เซอร์จะปฏิเสธทั้งหน้า ต้องสร้าง Response ใหม่ที่ไม่มีธง redirected ก่อน
function unredirect(response) {
  if (!response || !response.redirected) return response;
  return response.blob().then((body) => new Response(body, {
    status: response.status, statusText: response.statusText, headers: response.headers
  }));
}

self.addEventListener('fetch', (event) => {
  // Ignore non-GET requests and google analytics
  if (event.request.method !== 'GET' || event.request.url.includes('google-analytics') || event.request.url.includes('googletagmanager')) {
    return;
  }

  // คลิปของหน้า shorts.html: ไม่ผ่านแคช — ไฟล์ใหญ่ และ Safari เล่นวิดีโอต้องใช้ Range request ที่แคชตอบไม่ได้
  const url = new URL(event.request.url);
  // ข้อมูลของหน้า ajariyawat.html (/ajariyawat/): ไม่ผ่านแคชเช่นกัน — รายการเปลี่ยนทุกวัน แคชแบบ cache-first จะค้างของเก่า
  if (url.pathname.includes('/shorts/') || url.pathname.includes('/ajariyawat/') || url.pathname.includes('/vituntasa/') || url.pathname.includes('/library/') || url.pathname.includes('/moradok/') || url.pathname.includes('/vidisa76m/') || url.pathname.includes('/sukjai/') || /\.(mp4|webm|m4v)$/i.test(url.pathname)) {
    return;
  }

  event.respondWith(
    caches.match(event.request)
      .then((response) => {
        // Cache hit
        if (response) {
          return unredirect(response);
        }

        // Cache miss: fetch from network and dynamically cache
        return fetch(event.request).then(
          (response) => {
            // Check if we received a valid response
            if (!response || response.status !== 200 || response.type !== 'basic' && response.type !== 'cors') {
              return response;
            }

            // Clone the response
            const responseToCache = response.clone();

            caches.open(CACHE_NAME)
              .then((cache) => {
                // Don't cache SDKs if they are meant to be dynamic, but since it's an offline app, capturing everything is fine.
                cache.put(event.request, responseToCache);
              });

            return response;
          }
        ).catch(() => {
          // If network fails and it's navigation, return index.html
          if (event.request.mode === 'navigate') {
            return caches.match('./index.html').then(unredirect);
          }
        });
      })
  );
});
