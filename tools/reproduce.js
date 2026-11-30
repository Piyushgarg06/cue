const electron = require('electron');
const { app, BrowserWindow } = electron;
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

app.setName('Cue');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 440,
    height: 560,
    useContentSize: true,
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      partition: 'persist:cue-gemini'
    }
  });

  const web = win.webContents;

  web.once('did-finish-load', async () => {
    web.setZoomFactor(0.67);
    const cssPath = path.join(__dirname, '..', 'providers', 'gemini.css');
    await web.insertCSS(fs.readFileSync(cssPath, 'utf8'));

    setTimeout(async () => {
      web.setZoomFactor(0.67);

      const inspection = await web.executeJavaScript(`
        (() => {
          function toObj(r) {
            if (!r) return null;
            return { x: r.x, y: r.y, width: r.width, height: r.height, top: r.top, bottom: r.bottom };
          }

          // 1. Surface colors
          const bodyBg = window.getComputedStyle(document.body).backgroundColor;
          const htmlBg = window.getComputedStyle(document.documentElement).backgroundColor;
          const chatApp = document.querySelector('chat-app') || document.querySelector('main');
          const chatAppBg = chatApp ? window.getComputedStyle(chatApp).backgroundColor : null;

          // 2. Gradients / Scrims / Overlays
          const overlays = Array.from(document.querySelectorAll('[class*="gradient"], [class*="overlay"], [class*="scrim"], .input-gradient-overlay, .bottom-container, .toolbox-drawer')).map(el => ({
            tag: el.tagName,
            cls: el.className,
            rect: toObj(el.getBoundingClientRect()),
            bg: window.getComputedStyle(el).backgroundColor,
            bgImg: window.getComputedStyle(el).backgroundImage,
            display: window.getComputedStyle(el).display,
            position: window.getComputedStyle(el).position
          }));

          // 3. Conversation area and turns
          const conv = document.querySelector('chat-window, .conversation-container, main');
          const convStyle = conv ? window.getComputedStyle(conv) : null;

          // 4. Input element & active element
          const promptInput = document.querySelector('rich-textarea, .text-input-field_textarea, [contenteditable="true"]');
          const promptInputStyle = promptInput ? window.getComputedStyle(promptInput) : null;

          // 5. Query / response fonts if any existing
          const userQuery = document.querySelector('.user-query, [data-test-id*="user-query"], user-query');
          const modelResp = document.querySelector('model-response, .model-response, [data-test-id*="model-response"]');

          return {
            surface: { bodyBg, htmlBg, chatAppBg },
            overlays,
            conv: {
              rect: toObj(conv ? conv.getBoundingClientRect() : null),
              paddingTop: convStyle ? convStyle.paddingTop : null,
              marginTop: convStyle ? convStyle.marginTop : null,
              position: convStyle ? convStyle.position : null,
              top: convStyle ? convStyle.top : null
            },
            input: {
              activeElementTag: document.activeElement ? document.activeElement.tagName : null,
              activeElementCls: document.activeElement ? document.activeElement.className : null,
              isPromptActive: document.activeElement === promptInput || (promptInput && promptInput.contains(document.activeElement)),
              fontSize: promptInputStyle ? promptInputStyle.fontSize : null,
              lineHeight: promptInputStyle ? promptInputStyle.lineHeight : null
            },
            fonts: {
              userQueryFont: userQuery ? window.getComputedStyle(userQuery).fontSize : null,
              modelRespFont: modelResp ? window.getComputedStyle(modelResp).fontSize : null
            }
          };
        })()
      `, true);

      fs.writeFileSync(path.join(__dirname, 'reproduce-m0.json'), JSON.stringify(inspection, null, 2), 'utf8');
      app.quit();
    }, 2500);
  });

  web.loadURL('https://gemini.google.com/app');
});
