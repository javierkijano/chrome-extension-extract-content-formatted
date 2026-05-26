// background.js

// Configuración de los menús contextuales en la instalación
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "export-text",
    title: "Exportar texto seleccionado",
    contexts: ["selection"]
  });

  chrome.contextMenus.create({
    id: "export-content",
    title: "Exportar contenido seleccionado",
    contexts: ["selection"]
  });
});

// Listener para cuando el usuario pincha en una opción
chrome.contextMenus.onClicked.addListener((info, tab) => {
  (async () => {
    try {
      const mode = info.menuItemId;
      let selectionHtml = "";
      let selectionText = info.selectionText || "";
      let isTruncated = false;

      try {
        // Ejecutamos script en la pestaña activa, apuntando al frame exacto donde se hizo clic derecho
        const [results] = await chrome.scripting.executeScript({
          target: { 
            tabId: tab.id,
            frameIds: info.frameId !== undefined ? [info.frameId] : [0]
          },
          func: getSelectionHtml
        });
        
        const extraction = results?.result || { html: "", text: "" };
        selectionHtml = extraction.html || "";
        if (extraction.text) {
          selectionText = extraction.text;
        }
      } catch (scriptError) {
        console.warn("No se pudo inyectar el script de selección en el frame (puede ser una página protegida):", scriptError);
      }

      // Fallback final en caso de que no se pudiera capturar HTML ni texto del script (ej. chrome:// páginas)
      if (!selectionHtml && selectionText) {
        selectionHtml = `<div>${selectionText.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>`;
        isTruncated = true; // info.selectionText está truncado a un máximo por Chrome (IPC limit)
      }

      // Guardamos la información en el almacenamiento local para que el diálogo la lea
      await chrome.storage.local.set({
        exportData: {
          mode: mode === "export-text" ? "text" : "content",
          text: selectionText,
          html: selectionHtml,
          pageUrl: tab.url || "",
          pageTitle: tab.title || "exportacion",
          isTruncated: isTruncated
        }
      });

      // Intentamos centrar el diálogo respecto a la ventana actual
      let left = 100;
      let top = 100;
      const width = 800;
      const height = 700;

      try {
        const currentWindow = await chrome.windows.getCurrent();
        if (currentWindow && currentWindow.width && currentWindow.height) {
          left = Math.round(currentWindow.left + (currentWindow.width - width) / 2);
          top = Math.round(currentWindow.top + (currentWindow.height - height) / 2);
        }
      } catch (e) {
        console.error("Error al obtener la ventana actual:", e);
      }

      // Creamos la ventana de diálogo
      await chrome.windows.create({
        url: "dialog.html",
        type: "popup",
        width: width,
        height: height,
        left: Math.max(0, left),
        top: Math.max(0, top),
        focused: true
      });

    } catch (error) {
      console.error("Error al procesar la exportación desde el menú contextual:", error);
    }
  })();
});

// Función auxiliar que se inyecta en la página para capturar el HTML y Texto de la selección
function getSelectionHtml() {
  try {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return { html: "", text: "" };

    const text = sel.toString() || "";
    let html = "";

    try {
      const container = document.createElement("div");
      for (let i = 0; i < sel.rangeCount; i++) {
        container.appendChild(sel.getRangeAt(i).cloneContents());
      }
      html = container.innerHTML || "";
    } catch (cloneError) {
      console.warn("Error clonando HTML de la selección, cayendo a texto plano de la pestaña:", cloneError);
    }

    // Si la clonación HTML falló o está vacía, pero hay texto de selección
    if (!html && text) {
      // Reconstruir un HTML básico para no perder la longitud del texto
      html = `<div>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")}</div>`;
    }

    return { html, text };
  } catch (err) {
    console.error("Error en getSelectionHtml:", err);
    return { html: "", text: "" };
  }
}
