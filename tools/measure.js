const electron = require('electron');
const { app, BrowserWindow } = electron;
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

app.setName('Cue');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 440,
    height: 70,
    useContentSize: true,
    show: false,
    frame: false,
    transparent: true,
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
    const collapsedCssPath = path.join(__dirname, '..', 'providers', 'gemini-collapsed.css');
    
    const baseCssKey = await web.insertCSS(fs.readFileSync(cssPath, 'utf8'));
    const collapsedCssKey = await web.insertCSS(fs.readFileSync(collapsedCssPath, 'utf8'));

    setTimeout(async () => {
      web.setZoomFactor(0.67);

      // 1. Measure Collapsed state metrics
      const collapsed = await web.executeJavaScript(`
        (() => {
          function toObj(r) {
            if (!r) return null;
            return { x: r.x, y: r.y, width: r.width, height: r.height, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
          }
          const prompt = document.querySelector('input-area-v2, .text-input-field');
          const plusBtn = document.querySelector('button[aria-label*="Upload"], button[aria-label*="tools"], button[aria-label*="Add"]');
          const micBtn = document.querySelector('button[aria-label*="Dictate"], button[aria-label*="Voice"], button[aria-label*="mic"]');
          const textarea = document.querySelector('rich-textarea, .text-input-field_textarea, [contenteditable="true"]');
          const chat = document.querySelector('chat-window, .conversation-container, main');
          const chatHistory = document.querySelector('infinite-scroller, .chat-history');

          const promptRect = prompt ? prompt.getBoundingClientRect() : null;
          // Zoom factor is 0.67: window px = css px * 0.67
          const zoom = 0.67;

          return {
            windowSize: { width: 440, height: 70 },
            promptBar: promptRect ? {
              cssWidth: Math.round(promptRect.width),
              cssHeight: Math.round(promptRect.height),
              windowWidth: Math.round(promptRect.width * zoom),
              windowHeight: Math.round(promptRect.height * zoom),
              insetTopWindowPx: Math.round(promptRect.top * zoom),
              insetLeftWindowPx: Math.round(promptRect.left * zoom),
              insetRightWindowPx: Math.round((window.innerWidth - promptRect.right) * zoom),
              insetBottomWindowPx: Math.round((window.innerHeight - promptRect.bottom) * zoom)
            } : null,
            buttons: {
              plusVisible: Boolean(plusBtn && plusBtn.offsetParent !== null),
              micVisible: Boolean(micBtn && micBtn.offsetParent !== null),
              textareaVisible: Boolean(textarea && textarea.offsetParent !== null)
            },
            conversationHidden: Boolean(chatHistory ? window.getComputedStyle(chatHistory).display === 'none' : true),
            hasHorizontalScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth
          };
        })()
      `, true);

      // 2. Transition to Expanded state (440 x 560)
      win.setSize(440, 560);
      await web.removeInsertedCSS(collapsedCssKey);
      web.setZoomFactor(0.67);

      await new Promise(r => setTimeout(r, 400));

      // 3. Measure Expanded state metrics
      const expanded = await web.executeJavaScript(`
        (() => {
          function toObj(r) {
            if (!r) return null;
            return { x: r.x, y: r.y, width: r.width, height: r.height, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
          }
          const prompt = document.querySelector('input-area-v2, .text-input-field');
          const chatWindow = document.querySelector('chat-window, main');
          const chatHistory = document.querySelector('infinite-scroller, .chat-history, .conversation-container');
          const scrim = document.querySelector('.autosuggest-scrim, [class*="scrim"]');
          const gradient = document.querySelector('.top-gradient, .bottom-gradient, .input-gradient-overlay');
          const textarea = document.querySelector('rich-textarea, .text-input-field_textarea, [contenteditable="true"], .ql-editor');

          const bodyStyle = window.getComputedStyle(document.body);
          const promptRect = prompt ? prompt.getBoundingClientRect() : null;
          const chatRect = chatHistory ? chatHistory.getBoundingClientRect() : null;
          const textareaStyle = textarea ? window.getComputedStyle(textarea) : null;
          const zoom = 0.67;

          return {
            windowSize: { width: 440, height: 560 },
            promptBar: promptRect ? {
              topWindowPx: Math.round(promptRect.top * zoom),
              heightWindowPx: Math.round(promptRect.height * zoom),
              position: window.getComputedStyle(prompt).position
            } : null,
            chatHistory: chatRect ? {
              topWindowPx: Math.round(chatRect.top * zoom),
              heightWindowPx: Math.round(chatRect.height * zoom),
              overflowY: window.getComputedStyle(chatHistory).overflowY,
              display: window.getComputedStyle(chatHistory).display
            } : null,
            scrimDisplay: scrim ? window.getComputedStyle(scrim).display : 'none',
            gradientDisplay: gradient ? window.getComputedStyle(gradient).display : 'none',
            surfaceBackgroundColor: bodyStyle.backgroundColor,
            typography: {
              textareaFontSize: textareaStyle ? textareaStyle.fontSize : null,
              textareaLineHeight: textareaStyle ? textareaStyle.lineHeight : null
            }
          };
        })()
      `, true);

      const finalReport = {
        timestamp: new Date().toISOString(),
        collapsed,
        expanded
      };

      fs.writeFileSync(path.join(__dirname, 'measurements.json'), JSON.stringify(finalReport, null, 2), 'utf8');
      console.log('Measurements written to tools/measurements.json');
      app.quit();
    }, 2000);
  });

  web.loadURL('https://gemini.google.com/app');
});
