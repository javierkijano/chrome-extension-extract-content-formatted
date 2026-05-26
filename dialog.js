// dialog.js

// Estado global de la aplicación
let exportData = null;
let uniqueImages = [];
const imageMap = new Map(); // originalUrl -> imgObj
let activeTab = "visual"; // 'visual' | 'raw'
let imagesCompleted = 0;

// Estado de curación con IA e Historial
let isCurated = false;
let curatedMarkdown = "";
let lastMarkdownBackup = "";
let aiSettings = { provider: "openrouter", key: "", model: "google/gemini-2.5-flash" };
let currentProposedMarkdown = "";
let activeModelsList = [];

// Elementos del DOM
const sourceLink = document.getElementById("source-link");
const filenameInput = document.getElementById("filename-input");
const visualPreview = document.getElementById("visual-preview");
const rawMarkdownEditor = document.getElementById("raw-markdown-editor");
const imageCountSpan = document.getElementById("image-count");
const imagesContainer = document.getElementById("images-container");
const progressContainer = document.getElementById("download-progress-container");
const progressText = document.getElementById("progress-text");
const progressPercentage = document.getElementById("progress-percentage");
const progressBar = document.getElementById("progress-bar");
const btnSaveFolder = document.getElementById("btn-save-folder");
const btnDownloadZip = document.getElementById("btn-download-zip");
const btnCopyRaw = document.getElementById("btn-copy-raw");

// Iconos SVG para los toasts
const TOAST_ICONS = {
  success: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="width:100%;height:100%"><polyline points="20 6 9 17 4 12"/></svg>`,
  error: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="width:100%;height:100%"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  info: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#6366f1" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="width:100%;height:100%"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`,
  warning: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="width:100%;height:100%"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`
};

// Inicialización de la página al cargar
document.addEventListener("DOMContentLoaded", async () => {
  try {
    // 1. Obtener los datos del almacenamiento
    const stored = await chrome.storage.local.get("exportData");
    exportData = stored.exportData;

    if (!exportData) {
      showToast("No se encontraron datos para exportar.", "error");
      return;
    }

    // 2. Configurar enlace de origen
    if (exportData.pageUrl) {
      sourceLink.href = exportData.pageUrl;
      sourceLink.textContent = exportData.pageTitle || new URL(exportData.pageUrl).hostname;
    } else {
      sourceLink.textContent = "Desconocido";
    }

    // 3. Sanitizar y rellenar nombre de carpeta por defecto
    const sanitizedTitle = slugify(exportData.pageTitle || "exportacion-markdown");
    filenameInput.value = sanitizedTitle;

    // 4. Cargar configuraciones de IA
    await initAiSettings();

    // 5. Analizar selección según el modo
    if (exportData.mode === "text") {
      // Modo texto estructurado: procesar jerarquía HTML pero sin imágenes
      renderMarkdown();
      imageCountSpan.textContent = "0";
      // Ocultar sidebar
      document.querySelector(".main-grid").style.gridTemplateColumns = "1fr";
      document.querySelector(".right-panel").style.display = "none";
    } else {
      // Modo contenido HTML completo
      analyzeImages(exportData.html, exportData.pageUrl);
      renderMarkdown();
      downloadAllImages();
    }

    // 6. Configurar eventos de la interfaz
    setupEventListeners();

    // Advertir si la selección fue truncada por límites del navegador
    if (exportData.isTruncated) {
      showToast("La selección es muy grande. Se ha importado en texto plano y podría estar incompleta.", "warning");
    }

  } catch (error) {
    console.error("Error al inicializar el diálogo:", error);
    showToast("Error al inicializar la aplicación: " + error.message, "error");
  }
});

// Configuración de los eventos interactivos de la UI
function setupEventListeners() {
  // Pestañas
  document.getElementById("tab-visual").addEventListener("click", () => switchTab("visual"));
  document.getElementById("tab-raw").addEventListener("click", () => switchTab("raw"));

  // Copiar código markdown
  btnCopyRaw.addEventListener("click", () => {
    navigator.clipboard.writeText(rawMarkdownEditor.value);
    showToast("¡Markdown copiado al portapapeles!", "success");
  });

  // Botones de exportación
  btnSaveFolder.addEventListener("click", saveToFolder);
  btnDownloadZip.addEventListener("click", downloadZip);

  // Acciones de selección de imágenes en sidebar
  document.getElementById("btn-select-all").addEventListener("click", () => toggleAllImages(true));
  document.getElementById("btn-select-none").addEventListener("click", () => toggleAllImages(false));

  // --- NUEVOS EVENTOS DE IA ---
  // Panel de configuración de IA
  const settingsDrawer = document.getElementById("settings-drawer");
  document.getElementById("btn-toggle-settings").addEventListener("click", () => {
    settingsDrawer.classList.remove("hidden");
  });
  document.getElementById("btn-close-settings").addEventListener("click", () => {
    settingsDrawer.classList.add("hidden");
  });
  document.getElementById("settings-backdrop").addEventListener("click", () => {
    settingsDrawer.classList.add("hidden");
  });

  // Cambio de proveedor en configuración (con consulta dinámica de modelos)
  document.getElementById("ai-provider").addEventListener("change", async (e) => {
    const provider = e.target.value;
    const key = document.getElementById("ai-key").value.trim();
    await loadModelsForDropdown(provider, key, aiSettings.model);
  });

  // Consultar modelos en cuanto se modifique la clave API
  document.getElementById("ai-key").addEventListener("change", async (e) => {
    const provider = document.getElementById("ai-provider").value;
    const key = e.target.value.trim();
    await loadModelsForDropdown(provider, key, aiSettings.model);
  });

  // Probar si la clave API responde
  document.getElementById("btn-test-key").addEventListener("click", testApiKey);

  // Filtrar modelos en el selector mediante el input de búsqueda
  document.getElementById("ai-model-search").addEventListener("input", (e) => {
    const query = e.target.value.toLowerCase().trim();
    const modelSelect = document.getElementById("ai-model");
    const currentSelected = modelSelect.value;

    const filteredModels = activeModelsList.filter(model => {
      return model.label.toLowerCase().includes(query) || model.value.toLowerCase().includes(query);
    });

    if (filteredModels.length === 0) {
      modelSelect.innerHTML = "<option value=''>No se encontraron modelos</option>";
      modelSelect.disabled = true;
    } else {
      populateDropdown(modelSelect, filteredModels, currentSelected);
      modelSelect.disabled = false;
    }
  });

  // Recordar el último modelo elegido para este proveedor específico al cambiar la opción
  document.getElementById("ai-model").addEventListener("change", async (e) => {
    const provider = document.getElementById("ai-provider").value;
    const selectedModel = e.target.value;
    if (selectedModel && selectedModel !== "") {
      await chrome.storage.local.set({ [`lastModel_${provider}`]: selectedModel });
    }
  });

  // Guardar configuración de IA
  document.getElementById("btn-save-settings").addEventListener("click", saveAiSettings);

  // Panel de Curación con IA
  const aiDrawer = document.getElementById("ai-drawer");
  document.getElementById("btn-open-ai").addEventListener("click", () => {
    if (!rawMarkdownEditor.value.trim()) {
      showToast("El contenido está vacío.", "warning");
      return;
    }
    aiDrawer.classList.remove("hidden");
    showAiScreen("input");
  });
  document.getElementById("btn-close-ai").addEventListener("click", () => {
    aiDrawer.classList.add("hidden");
  });
  document.getElementById("ai-backdrop").addEventListener("click", () => {
    aiDrawer.classList.add("hidden");
  });

  // Ajustes predefinidos (Presets)
  const presets = document.querySelectorAll(".preset-btn");
  presets.forEach(btn => {
    btn.addEventListener("click", (e) => {
      document.getElementById("ai-instructions").value = e.target.getAttribute("data-prompt");
    });
  });

  // Ejecutar curación con IA
  document.getElementById("btn-execute-ai").addEventListener("click", executeAiCuration);

  // Aceptar propuesta de IA
  document.getElementById("btn-accept-proposal").addEventListener("click", acceptAiProposal);

  // Descartar propuesta (volver a instrucciones)
  document.getElementById("btn-reject-proposal").addEventListener("click", () => {
    showAiScreen("input");
  });

  // Deshacer curación de IA
  document.getElementById("btn-undo-ai").addEventListener("click", undoAiCuration);
}

// Alternar entre pestañas de vista previa y código plano
function switchTab(tabName) {
  if (activeTab === tabName) return;
  activeTab = tabName;

  document.getElementById("tab-visual").classList.toggle("active", tabName === "visual");
  document.getElementById("tab-raw").classList.toggle("active", tabName === "raw");
  
  document.getElementById("pane-visual").classList.toggle("active", tabName === "visual");
  document.getElementById("pane-raw").classList.toggle("active", tabName === "raw");

  if (tabName === "visual") {
    // Sincronizar vista previa visual con el Markdown actual en el editor
    visualPreview.innerHTML = parseMarkdownToHtml(rawMarkdownEditor.value);
  }
}

// Analizar la selección HTML para extraer las imágenes únicas y preparar el listado
function analyzeImages(html, pageUrl) {
  const tempDiv = document.createElement("div");
  tempDiv.innerHTML = html;
  
  const imgs = tempDiv.querySelectorAll("img");
  let imgIndex = 1;

  imgs.forEach(img => {
    const src = img.getAttribute("src");
    if (!src) return;

    // Resolver a URL absoluta si es relativa
    const absoluteUrl = resolveUrl(src, pageUrl);

    if (!imageMap.has(absoluteUrl)) {
      let filename = getFilenameFromUrl(absoluteUrl);
      if (!filename) {
        filename = `imagen_${imgIndex}.png`;
      } else {
        // Evitar colisiones de nombres de archivos
        let base = filename.substring(0, filename.lastIndexOf("."));
        let ext = filename.substring(filename.lastIndexOf("."));
        let nameCollision = uniqueImages.some(item => item.filename === filename);
        let counter = 1;
        while (nameCollision) {
          filename = `${base}_${counter}${ext}`;
          nameCollision = uniqueImages.some(item => item.filename === filename);
          counter++;
        }
      }

      const imgObj = {
        id: `img_${imgIndex++}`,
        originalUrl: absoluteUrl,
        filename: filename,
        status: "pending",
        blob: null,
        checkboxChecked: true
      };

      imageMap.set(absoluteUrl, imgObj);
      uniqueImages.push(imgObj);
    }
  });

  // Actualizar contador y renderizar lista
  imageCountSpan.textContent = uniqueImages.length;
  renderImagesList();
}

// Renderizar la lista de imágenes en el sidebar lateral
function renderImagesList() {
  if (uniqueImages.length === 0) return;

  imagesContainer.innerHTML = "";
  uniqueImages.forEach(img => {
    const card = document.createElement("div");
    card.className = "image-card";
    card.dataset.id = img.id;

    card.innerHTML = `
      <label class="checkbox-container">
        <input type="checkbox" ${img.checkboxChecked ? "checked" : ""} id="checkbox-${img.id}">
        <span class="checkmark"></span>
      </label>
      <div class="image-thumbnail-wrapper">
        <img src="${img.originalUrl}" class="image-thumbnail" alt="mini" onerror="this.src='data:image/svg+xml;utf8,<svg xmlns=\\'http://www.w3.org/2000/svg\\' viewBox=\\'0 0 24 24\\' fill=\\'none\\' stroke=\\'%236b7280\\' stroke-width=\\'2\\'><rect x=\\'3\\' y=\\'3\\' width=\\'18\\' height=\\'18\\' rx=\\'2\\' ry=\\'2\\'/><circle cx=\\'8.5\\' cy=\\'8.5\\' r=\\'1.5\\'/><polyline points=\\'21 15 16 10 5 21\\'/></svg>'">
      </div>
      <div class="image-info">
        <div class="image-name" title="${img.filename}">${img.filename}</div>
        <div class="image-meta">
          <span class="badge badge-pending" id="badge-${img.id}">Cargando</span>
        </div>
      </div>
    `;

    imagesContainer.appendChild(card);

    // Event listener para el checkbox
    card.querySelector(`input[type="checkbox"]`).addEventListener("change", (e) => {
      img.checkboxChecked = e.target.checked;
      renderMarkdown();
    });
  });
}

// Marcar/Desmarcar todas las imágenes a la vez
function toggleAllImages(checked) {
  uniqueImages.forEach(img => {
    img.checkboxChecked = checked;
    const chk = document.getElementById(`checkbox-${img.id}`);
    if (chk) chk.checked = checked;
  });
  renderMarkdown();
}

// Genera y renderiza el contenido en formato Markdown
function renderMarkdown() {
  if (isCurated) {
    rawMarkdownEditor.value = curatedMarkdown;
    visualPreview.innerHTML = parseMarkdownToHtml(curatedMarkdown);
    return;
  }

  const tempDiv = document.createElement("div");
  tempDiv.innerHTML = exportData.html;

  // Convertir el DOM a Markdown
  const markdown = convertDomToMarkdown(tempDiv);
  rawMarkdownEditor.value = markdown;

  // Renderizar vista previa visual de forma consistente desde el Markdown generado
  visualPreview.innerHTML = parseMarkdownToHtml(markdown);
}

// Caminante recursivo del DOM para traducir HTML a sintaxis Markdown
function convertDomToMarkdown(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  // Filtrar scripts, estilos, iframes, etc.
  const tagName = node.tagName.toUpperCase();
  if (["SCRIPT", "STYLE", "IFRAME", "NOSCRIPT", "HEAD"].includes(tagName)) {
    return "";
  }

  let childrenMarkdown = "";
  for (const child of node.childNodes) {
    childrenMarkdown += convertDomToMarkdown(child);
  }

  switch (tagName) {
    case "H1": return `\n# ${childrenMarkdown.trim()}\n\n`;
    case "H2": return `\n## ${childrenMarkdown.trim()}\n\n`;
    case "H3": return `\n### ${childrenMarkdown.trim()}\n\n`;
    case "H4": return `\n#### ${childrenMarkdown.trim()}\n\n`;
    case "H5": return `\n##### ${childrenMarkdown.trim()}\n\n`;
    case "H6": return `\n###### ${childrenMarkdown.trim()}\n\n`;
    case "P": return `\n${childrenMarkdown.trim()}\n\n`;
    case "BR": return `\n`;
    case "STRONG":
    case "B": return `**${childrenMarkdown.trim()}**`;
    case "EM":
    case "I": return `*${childrenMarkdown.trim()}*`;
    case "CODE": {
      if (node.parentElement && node.parentElement.tagName.toUpperCase() === "PRE") {
        return childrenMarkdown;
      }
      return `\`${childrenMarkdown}\``;
    }
    case "PRE": {
      let lang = "";
      const codeElem = node.querySelector("code");
      if (codeElem) {
        const classes = Array.from(codeElem.classList);
        const langClass = classes.find(c => c.startsWith("language-") || c.startsWith("lang-"));
        if (langClass) {
          lang = langClass.replace("language-", "").replace("lang-", "");
        }
      }
      const text = node.textContent;
      return `\n\`\`\`${lang}\n${text.trim()}\n\`\`\`\n\n`;
    }
    case "A": {
      const href = node.getAttribute("href") || "";
      const absoluteUrl = resolveUrl(href, exportData.pageUrl);
      return `[${childrenMarkdown.trim()}](${absoluteUrl})`;
    }
    case "IMG": {
      if (exportData.mode === "text") {
        return "";
      }
      const src = node.getAttribute("src") || "";
      const alt = node.getAttribute("alt") || "imagen";
      const absoluteUrl = resolveUrl(src, exportData.pageUrl);
      const imgObj = imageMap.get(absoluteUrl);

      if (imgObj) {
        if (!imgObj.checkboxChecked) {
          return ""; // Excluido por el usuario
        }
        return `![${alt}](images/${imgObj.filename})`;
      }
      return `![${alt}](${src})`;
    }
    case "UL": return `\n${childrenMarkdown}\n`;
    case "OL": return `\n${childrenMarkdown}\n`;
    case "LI": {
      const parent = node.parentElement;
      const isOl = parent && parent.tagName.toUpperCase() === "OL";
      if (isOl) {
        const siblings = Array.from(parent.children).filter(c => c.tagName.toUpperCase() === "LI");
        const idx = siblings.indexOf(node) + 1;
        return `${idx}. ${childrenMarkdown.trim()}\n`;
      }
      return `- ${childrenMarkdown.trim()}\n`;
    }
    case "BLOCKQUOTE": {
      const lines = childrenMarkdown.trim().split("\n");
      const quoted = lines.map(line => `> ${line}`).join("\n");
      return `\n${quoted}\n\n`;
    }
    case "TABLE": {
      return formatTable(node);
    }
    default: {
      // Comprobar si es un elemento de bloque para añadir saltos de línea
      const display = window.getComputedStyle(node).display || "";
      const isBlock = ["block", "flex", "grid", "table", "section", "article", "div"].includes(display.toLowerCase()) || 
                      ["DIV", "HR", "SECTION", "ARTICLE", "HEADER", "FOOTER"].includes(tagName);
      if (isBlock) {
        return `\n${childrenMarkdown}\n`;
      }
      return childrenMarkdown;
    }
  }
}

// Convertir tablas HTML a sintaxis Markdown
function formatTable(tableNode) {
  const rows = Array.from(tableNode.querySelectorAll("tr"));
  if (rows.length === 0) return "";

  let mdTable = "\n";
  let hasHeader = false;

  const firstRowCells = Array.from(rows[0].querySelectorAll("th, td"));
  const columnCount = firstRowCells.length;
  
  // Fila cabecera
  mdTable += "| " + firstRowCells.map(cell => {
    if (cell.tagName.toUpperCase() === "TH") hasHeader = true;
    return cell.textContent.trim().replace(/\n/g, " ");
  }).join(" | ") + " |\n";

  // Fila separadora
  mdTable += "| " + Array(columnCount).fill("---").join(" | ") + " |\n";

  // Filas de datos
  for (let i = 1; i < rows.length; i++) {
    const cells = Array.from(rows[i].querySelectorAll("td, th"));
    if (cells.length === 0) continue;
    
    const cellTexts = [];
    for (let c = 0; c < columnCount; c++) {
      const cellText = cells[c] ? cells[c].textContent.trim().replace(/\n/g, " ") : "";
      cellTexts.push(cellText);
    }
    mdTable += "| " + cellTexts.join(" | ") + " |\n";
  }
  mdTable += "\n";
  return mdTable;
}

// Iniciar descarga asíncrona de todas las imágenes únicas
async function downloadAllImages() {
  if (uniqueImages.length === 0) return;

  progressContainer.classList.remove("hidden");
  updateProgress(0);

  const downloadPromises = uniqueImages.map(async (img) => {
    try {
      const blob = await fetchImageAsBlob(img.originalUrl);
      img.blob = blob;
      img.status = "success";

      // Actualizar extensión si el tipo MIME no coincide
      if (!img.originalUrl.startsWith("data:") && blob.type) {
        const mimeExt = getExtensionFromMime(blob.type);
        if (mimeExt && !img.filename.endsWith(mimeExt)) {
          const oldName = img.filename;
          const base = oldName.substring(0, oldName.lastIndexOf("."));
          img.filename = `${base}${mimeExt}`;
          
          // Actualizar nombre en la UI
          const card = document.querySelector(`.image-card[data-id="${img.id}"]`);
          if (card) {
            card.querySelector(".image-name").textContent = img.filename;
            card.querySelector(".image-name").title = img.filename;
          }
        }
      }

      updateImageBadge(img.id, "Listo", "success");
    } catch (err) {
      console.error("Error al descargar imagen:", img.originalUrl, err);
      img.status = "error";
      updateImageBadge(img.id, "Error", "error");
    } finally {
      imagesCompleted++;
      updateProgress(Math.round((imagesCompleted / uniqueImages.length) * 100));
    }
  });

  await Promise.all(downloadPromises);
  
  // Pequeño retardo antes de ocultar la barra de progreso
  setTimeout(() => {
    progressContainer.classList.add("hidden");
  }, 1500);
}

// Actualizar barra de progreso de descargas
function updateProgress(percent) {
  progressBar.style.width = `${percent}%`;
  progressPercentage.textContent = `${percent}%`;
  if (percent >= 100) {
    progressText.textContent = "Todas las descargas completadas";
  } else {
    progressText.textContent = `Descargando imágenes (${imagesCompleted}/${uniqueImages.length})...`;
  }
}

// Actualizar la insignia visual del estado de descarga de una imagen en el listado
function updateImageBadge(id, text, statusType) {
  const badge = document.getElementById(`badge-${id}`);
  if (badge) {
    badge.className = `badge badge-${statusType}`;
    badge.textContent = text;
  }
}

// Fetch helper que maneja Data URLs y peticiones con reintentos
async function fetchImageAsBlob(url) {
  if (url.startsWith("data:")) {
    return dataURLtoBlob(url);
  }

  // Realizar fetch estándar
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return await response.blob();
}

// Convertir Data URL base64 a un Blob nativo de JS
function dataURLtoBlob(dataurl) {
  const arr = dataurl.split(",");
  const mime = arr[0].match(/:(.*?);/)[1];
  const bstr = atob(arr[1]);
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while (n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return new Blob([u8arr], { type: mime });
}

// Obtener extensión adecuada desde el tipo MIME
function getExtensionFromMime(mimeType) {
  const map = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/svg+xml": ".svg",
    "image/x-icon": ".ico"
  };
  return map[mimeType.toLowerCase()] || null;
}

// Extraer y limpiar nombre de archivo original desde una URL
function getFilenameFromUrl(url) {
  if (url.startsWith("data:")) {
    const mime = url.split(",")[0].match(/:(.*?);/);
    const ext = mime ? getExtensionFromMime(mime[1]) || ".png" : ".png";
    return `imagen_data${ext}`;
  }
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname;
    const lastSegment = pathname.substring(pathname.lastIndexOf("/") + 1);
    const filename = lastSegment.split("?")[0];
    if (filename && filename.includes(".")) {
      // Limpiar caracteres extraños
      const clean = filename.replace(/[^a-zA-Z0-9_\-\.]/g, "_");
      return clean;
    }
  } catch (e) {}
  return "";
}

// Resolver URLs relativas
function resolveUrl(url, baseUrl) {
  try {
    return new URL(url, baseUrl).href;
  } catch (e) {
    return url;
  }
}

// Sanitizar cadenas para nombres de carpetas seguros en disco
function slugify(text) {
  return text
    .toString()
    .toLowerCase()
    .normalize("NFD") // Normalizar acentos
    .replace(/[\u0300-\u036f]/g, "") // Eliminar acentos
    .trim()
    .replace(/\s+/g, "-") // Reemplazar espacios por guiones
    .replace(/[^\w\-\.]/g, "") // Eliminar caracteres no válidos (dejando puntos para la extensión si la hubiera)
    .replace(/\-\-+/g, "-") // Reemplazar guiones múltiples
    .substring(0, 100); // Cortar longitud excesiva
}

function sanitizeFilename(name) {
  return name
    .replace(/[\\/:*?"<>|]/g, "_")
    .trim();
}

// --- MÉTODOS DE EXPORTACIÓN ---

// 1. Guardar a Carpeta Local (File System Access API)
async function saveToFolder() {
  try {
    // Validar descargas pendientes de imágenes
    const pendingImages = uniqueImages.filter(img => img.checkboxChecked && img.status === "pending");
    if (pendingImages.length > 0) {
      showToast("Espera a que finalicen las descargas de imágenes...", "warning");
      return;
    }

    const folderName = sanitizeFilename(filenameInput.value.trim() || "seleccion-exportada");

    // 1. Solicitar directorio de destino al usuario (sugerimos Documentos)
    const dirHandle = await window.showDirectoryPicker({
      mode: "readwrite",
      startIn: "documents"
    });

    showToast("Escribiendo archivos...", "info");

    // 2. Crear subcarpeta raíz del proyecto
    const projectDirHandle = await dirHandle.getDirectoryHandle(folderName, { create: true });

    // 3. Crear y escribir index.md
    const mdFileHandle = await projectDirHandle.getFileHandle("index.md", { create: true });
    const mdWritable = await mdFileHandle.createWritable();
    await mdWritable.write(rawMarkdownEditor.value);
    await mdWritable.close();

    // 4. Escribir imágenes en subcarpeta /images
    const checkedImages = uniqueImages.filter(img => img.checkboxChecked && img.status === "success" && img.blob);
    if (checkedImages.length > 0) {
      const imagesDirHandle = await projectDirHandle.getDirectoryHandle("images", { create: true });
      for (const img of checkedImages) {
        try {
          const imgFileHandle = await imagesDirHandle.getFileHandle(img.filename, { create: true });
          const imgWritable = await imgFileHandle.createWritable();
          await imgWritable.write(img.blob);
          await imgWritable.close();
        } catch (imgErr) {
          console.error(`No se pudo guardar la imagen ${img.filename}:`, imgErr);
        }
      }
    }

    showToast("¡Exportado correctamente a la carpeta local!", "success");
    
    // Auto-cierre opcional tras éxito
    setTimeout(() => { window.close(); }, 2000);

  } catch (error) {
    if (error.name === "AbortError") {
      showToast("Guardado cancelado por el usuario", "warning");
    } else {
      console.error(error);
      showToast("Error al guardar en carpeta: " + error.message, "error");
    }
  }
}

// 2. Descargar como archivo comprimido ZIP (JSZip)
async function downloadZip() {
  try {
    const pendingImages = uniqueImages.filter(img => img.checkboxChecked && img.status === "pending");
    if (pendingImages.length > 0) {
      showToast("Espera a que finalicen las descargas de imágenes...", "warning");
      return;
    }

    const folderName = sanitizeFilename(filenameInput.value.trim() || "seleccion-exportada");

    showToast("Preparando archivo ZIP...", "info");

    const zip = new JSZip();
    const projectFolder = zip.folder(folderName);

    // Añadir index.md al ZIP
    projectFolder.file("index.md", rawMarkdownEditor.value);

    // Añadir imágenes a la subcarpeta /images del ZIP
    const checkedImages = uniqueImages.filter(img => img.checkboxChecked && img.status === "success" && img.blob);
    if (checkedImages.length > 0) {
      const imagesFolder = projectFolder.folder("images");
      checkedImages.forEach(img => {
        imagesFolder.file(img.filename, img.blob);
      });
    }

    // Generar archivo comprimido
    const zipBlob = await zip.generateAsync({ type: "blob" });

    // Descargar mediante la simulación de enlace DOM para no depender obligatoriamente de permisos extras
    const downloadUrl = URL.createObjectURL(zipBlob);
    const a = document.createElement("a");
    a.href = downloadUrl;
    a.download = `${folderName}.zip`;
    document.body.appendChild(a);
    a.click();
    
    // Limpieza
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(downloadUrl);
    }, 100);

    showToast("¡Archivo ZIP descargado con éxito!", "success");

    setTimeout(() => { window.close(); }, 2000);

  } catch (error) {
    console.error(error);
    showToast("Error al generar archivo ZIP: " + error.message, "error");
  }
}

// --- UTILIDADES ---

let toastTimeoutId = null;

// Mostrar un toast del sistema flotante
function showToast(message, type = "info") {
  const toast = document.getElementById("toast");
  const toastIcon = document.getElementById("toast-icon");
  const toastMessage = document.getElementById("toast-message");

  if (toastTimeoutId) {
    clearTimeout(toastTimeoutId);
  }

  toastIcon.innerHTML = TOAST_ICONS[type] || "";
  toastMessage.textContent = message;

  toast.className = "toast show";
  
  const duration = type === "error" ? 8000 : 3500;
  toastTimeoutId = setTimeout(() => {
    toast.className = "toast hidden";
    toastTimeoutId = null;
  }, duration);
}

// Escapar HTML básico para vista previa de texto plano
function escapeHtml(text) {
  if (typeof text !== "string") return "";
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// --- LOGICA DE CURACIÓN E INTEGRACIÓN CON MODELOS LLM ---

const FALLBACK_MODELS = {
  google: [
    { value: "models/gemini-3.5-flash", label: "Gemini 3.5 Flash" },
    { value: "models/gemini-3.1-pro", label: "Gemini 3.1 Pro" },
    { value: "models/gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite" },
    { value: "models/gemini-2.5-pro", label: "Gemini 2.5 Pro" },
    { value: "models/gemini-2.5-flash", label: "Gemini 2.5 Flash" }
  ],
  openai: [
    { value: "gpt-5.5", label: "GPT-5.5" },
    { value: "gpt-5.5-pro", label: "GPT-5.5 Pro" },
    { value: "gpt-5.5-instant", label: "GPT-5.5 Instant" },
    { value: "gpt-5.4-pro", label: "GPT-5.4 Pro" },
    { value: "gpt-5.4-mini", label: "GPT-5.4 Mini" },
    { value: "gpt-4o", label: "GPT-4o" },
    { value: "gpt-4o-mini", label: "GPT-4o Mini" }
  ],
  openrouter: [
    { value: "google/gemini-2.5-flash", label: "Google: Gemini 2.5 Flash" },
    { value: "google/gemini-2.5-pro", label: "Google: Gemini 2.5 Pro" },
    { value: "anthropic/claude-3.5-sonnet", label: "Anthropic: Claude 3.5 Sonnet" },
    { value: "meta-llama/llama-3-8b-instruct", label: "Meta: Llama 3 8B Instruct" },
    { value: "deepseek/deepseek-chat", label: "DeepSeek V3 (Chat)" }
  ]
};

// Cargar ajustes almacenados de IA
async function initAiSettings() {
  const stored = await chrome.storage.local.get("aiSettings");
  if (stored.aiSettings) {
    aiSettings = stored.aiSettings;
  }
  
  document.getElementById("ai-provider").value = aiSettings.provider;
  document.getElementById("ai-key").value = aiSettings.key || "";
  
  // Obtener el último modelo guardado para este proveedor específico, si existe
  const storageKey = `lastModel_${aiSettings.provider}`;
  const storedModel = await chrome.storage.local.get(storageKey);
  const selectedModel = storedModel[storageKey] || aiSettings.model;
  
  // Cargar la lista de modelos de forma dinámica
  await loadModelsForDropdown(aiSettings.provider, aiSettings.key, selectedModel);
}

// Consultar los modelos disponibles usando la API Key del usuario (o pública si es OpenRouter)
async function fetchModelsFromAPI(provider, apiKey) {
  try {
    if (provider === "google") {
      if (!apiKey) return null;
      const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error("Error en respuesta de Google.");
      const data = await response.json();
      
      if (data.models && Array.isArray(data.models)) {
        return data.models
          .filter(m => m.supportedGenerationMethods && m.supportedGenerationMethods.includes("generateContent"))
          .map(m => ({
            value: m.name,
            label: m.displayName || m.name.replace("models/", "")
          }));
      }
    } else if (provider === "openai") {
      if (!apiKey) return null;
      const url = "https://api.openai.com/v1/models";
      const response = await fetch(url, {
        headers: {
          "Authorization": `Bearer ${apiKey}`
        }
      });
      if (!response.ok) throw new Error("Error en respuesta de OpenAI.");
      const data = await response.json();
      
      if (data.data && Array.isArray(data.data)) {
        return data.data
          .filter(m => m.id.startsWith("gpt-") || m.id.startsWith("o1-") || m.id.startsWith("o3-"))
          .map(m => ({
            value: m.id,
            label: m.id.toUpperCase()
          }));
      }
    } else if (provider === "openrouter") {
      const url = "https://openrouter.ai/api/v1/models";
      const response = await fetch(url);
      if (!response.ok) throw new Error("Error en respuesta de OpenRouter.");
      const data = await response.json();
      
      if (data.data && Array.isArray(data.data)) {
        return data.data.map(m => ({
          value: m.id,
          label: m.name || m.id
        }));
      }
    }
  } catch (err) {
    console.error("Error al consultar modelos dinámicos:", err);
  }
  return null;
}

// Cargar y rellenar las opciones en la interfaz
async function loadModelsForDropdown(provider, apiKey, defaultModel) {
  const modelSelect = document.getElementById("ai-model");
  modelSelect.innerHTML = "<option>Consultando modelos disponibles...</option>";
  modelSelect.disabled = true;
  
  // Limpiar input de búsqueda de modelos al recargar o cambiar de proveedor
  const searchInput = document.getElementById("ai-model-search");
  if (searchInput) {
    searchInput.value = "";
  }
  
  // Obtener el último modelo guardado para este proveedor
  const storageKey = `lastModel_${provider}`;
  const stored = await chrome.storage.local.get(storageKey);
  let selectedModel = stored[storageKey] || defaultModel;

  // Si no hay un modelo guardado, asegurar que defaultModel pertenezca al proveedor actual,
  // de lo contrario usar el primero del fallback.
  if (!stored[storageKey]) {
    const hasModelInFallback = FALLBACK_MODELS[provider] && FALLBACK_MODELS[provider].some(m => m.value === defaultModel);
    if (!hasModelInFallback) {
      selectedModel = FALLBACK_MODELS[provider] && FALLBACK_MODELS[provider][0] ? FALLBACK_MODELS[provider][0].value : "";
    }
  }
  
  let models = null;
  // Para OpenRouter no es estrictamente obligatoria la key para ver los modelos
  if (apiKey || provider === "openrouter") {
    models = await fetchModelsFromAPI(provider, apiKey);
  }
  
  let modelsToUse;
  if (models && models.length > 0) {
    modelsToUse = models;
    // Cachear localmente
    const cacheKey = `cachedModels_${provider}`;
    await chrome.storage.local.set({ [cacheKey]: models });
  } else {
    // Si falla o no hay clave, tirar de cache o de fallback estático
    const cacheKey = `cachedModels_${provider}`;
    const cached = await chrome.storage.local.get(cacheKey);
    modelsToUse = cached[cacheKey] || FALLBACK_MODELS[provider];
  }

  // Guardar en la variable global para el filtrado por texto
  activeModelsList = modelsToUse;

  populateDropdown(modelSelect, activeModelsList, selectedModel);
}

// Insertar elementos en el dropdown
function populateDropdown(selectElement, models, selectedModel) {
  selectElement.innerHTML = "";
  selectElement.disabled = false;
  
  if (!models || !Array.isArray(models)) {
    return;
  }
  
  // Ordenar alfabéticamente por 'label' de forma insensible a mayúsculas/minúsculas
  const sortedModels = [...models].sort((a, b) => {
    const labelA = a.label || "";
    const labelB = b.label || "";
    return labelA.localeCompare(labelB, 'es', { sensitivity: 'base' });
  });
  
  sortedModels.forEach(model => {
    const opt = document.createElement("option");
    opt.value = model.value;
    opt.textContent = model.label;
    if (model.value === selectedModel) {
      opt.selected = true;
    }
    selectElement.appendChild(opt);
  });
}

// Guardar ajustes en storage
async function saveAiSettings() {
  const provider = document.getElementById("ai-provider").value;
  const key = document.getElementById("ai-key").value.trim();
  const model = document.getElementById("ai-model").value;
  
  aiSettings = { provider, key, model };
  await chrome.storage.local.set({ 
    aiSettings,
    [`lastModel_${provider}`]: model
  });
  
  showToast("Configuración de IA guardada con éxito", "success");
  document.getElementById("settings-drawer").classList.add("hidden");
}

// Probar si la clave API responde
async function testApiKey() {
  const provider = document.getElementById("ai-provider").value;
  const key = document.getElementById("ai-key").value.trim();
  const btn = document.getElementById("btn-test-key");

  if (!key) {
    showToast("Por favor, introduce una clave API para probar.", "warning");
    return;
  }

  const originalText = btn.textContent;
  btn.textContent = "Probando...";
  btn.disabled = true;

  try {
    let isValid = false;
    let errorMessage = "";

    if (provider === "google") {
      const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${key}`;
      const response = await fetch(url);
      if (response.ok) {
        isValid = true;
      } else {
        const err = await response.json().catch(() => ({}));
        errorMessage = err.error?.message || `Error HTTP ${response.status}`;
      }
    } else if (provider === "openai") {
      const url = "https://api.openai.com/v1/models";
      const response = await fetch(url, {
        headers: {
          "Authorization": `Bearer ${key}`
        }
      });
      if (response.ok) {
        isValid = true;
      } else {
        const err = await response.json().catch(() => ({}));
        errorMessage = err.error?.message || `Error HTTP ${response.status}`;
      }
    } else if (provider === "openrouter") {
      const url = "https://openrouter.ai/api/v1/auth/key";
      const response = await fetch(url, {
        headers: {
          "Authorization": `Bearer ${key}`
        }
      });
      if (response.ok) {
        isValid = true;
      } else {
        const err = await response.json().catch(() => ({}));
        errorMessage = err.error?.message || `Error HTTP ${response.status}`;
      }
    }

    if (isValid) {
      showToast(`¡Conexión exitosa! La clave de ${getProviderLabel(provider)} responde correctamente.`, "success");
    } else {
      showToast(`Error al validar la clave: ${errorMessage}`, "error");
    }
  } catch (err) {
    console.error("Error al probar la clave API:", err);
    showToast("Error de red/conexión al intentar validar la clave.", "error");
  } finally {
    btn.textContent = originalText;
    btn.disabled = false;
  }
}

function getProviderLabel(provider) {
  if (provider === "google") return "Google Gemini";
  if (provider === "openai") return "OpenAI";
  if (provider === "openrouter") return "OpenRouter";
  return provider;
}

// Alternar pantallas de carga/comparación en el panel de IA
function showAiScreen(screenName) {
  document.getElementById("ai-input-screen").classList.toggle("hidden", screenName !== "input");
  document.getElementById("ai-loading-screen").classList.toggle("hidden", screenName !== "loading");
  document.getElementById("ai-compare-screen").classList.toggle("hidden", screenName !== "compare");
}

// Ejecutar curación con el modelo seleccionado
async function executeAiCuration() {
  // Limpiar mensaje de error previo
  const errContainer = document.getElementById("ai-error-message");
  if (errContainer) {
    errContainer.classList.add("hidden");
    errContainer.textContent = "";
  }

  if (!aiSettings.key) {
    showToast("Por favor, introduce tu API Key en la configuración primero.", "warning");
    document.getElementById("settings-drawer").classList.remove("hidden");
    document.getElementById("ai-drawer").classList.add("hidden");
    return;
  }
  
  const instructions = document.getElementById("ai-instructions").value.trim();
  if (!instructions) {
    showToast("Introduce instrucciones para curar el Markdown.", "warning");
    return;
  }
  
  showAiScreen("loading");
  const currentMarkdown = rawMarkdownEditor.value;
  
  try {
    let proposed = "";
    if (aiSettings.provider === "google") {
      proposed = await callGeminiAPI(aiSettings.key, aiSettings.model, currentMarkdown, instructions);
    } else if (aiSettings.provider === "openai") {
      proposed = await callOpenAIAPI(aiSettings.key, aiSettings.model, currentMarkdown, instructions);
    } else if (aiSettings.provider === "openrouter") {
      proposed = await callOpenRouterAPI(aiSettings.key, aiSettings.model, currentMarkdown, instructions);
    }
    
    currentProposedMarkdown = proposed;
    
    // Rellenar pantalla de comparación
    document.getElementById("ai-compare-original").value = currentMarkdown;
    document.getElementById("ai-compare-proposed").value = proposed;
    
    showAiScreen("compare");
  } catch (err) {
    console.error("Curation API error:", err);
    if (errContainer) {
      errContainer.textContent = `Error en API (modelo ${aiSettings.model}): ${err.message}`;
      errContainer.classList.remove("hidden");
    }
    showToast(`Error en API (modelo ${aiSettings.model})`, "error");
    showAiScreen("input");
  }
}

// Llamada HTTP a la API de Google Gemini
async function callGeminiAPI(apiKey, model, currentMarkdown, instructions) {
  const modelIdentifier = model.startsWith("models/") ? model : `models/${model}`;
  const url = `https://generativelanguage.googleapis.com/v1beta/${modelIdentifier}:generateContent?key=${apiKey}`;
  const prompt = `Eres un redactor profesional y experto en Markdown.
Tu tarea es modificar, corregir y formatear el siguiente contenido Markdown según las instrucciones del usuario.
Reglas críticas:
1. Devuelve ÚNICAMENTE el código Markdown modificado.
2. NO incluyas explicaciones, introducciones ni bloques de código formateados con tres comillas invertidas (\`\`\`) alrededor del resultado global. Entrega el Markdown en bruto.
3. Mantén los enlaces y referencias a imágenes (por ejemplo, 'images/imagen_x.png') si son válidos e importantes.

Instrucciones del usuario: ${instructions}

Markdown original:
${currentMarkdown}`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.3
      }
    })
  });

  const data = await response.json().catch(() => ({}));
  if (data.error) {
    throw new Error(data.error.message || JSON.stringify(data.error));
  }

  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }

  let resultText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!resultText) throw new Error("No se obtuvo respuesta del modelo.");
  
  return cleanMarkdownCodeBlocks(resultText);
}

// Llamada HTTP a la API de OpenAI Chat
async function callOpenAIAPI(apiKey, model, currentMarkdown, instructions) {
  const url = "https://api.openai.com/v1/chat/completions";
  const systemPrompt = `Eres un redactor profesional y experto en Markdown.
Tu tarea es modificar, corregir y formatear el contenido Markdown provisto según las instrucciones del usuario.
Reglas críticas:
1. Devuelve ÚNICAMENTE el código Markdown modificado.
2. NO incluyas explicaciones, introducciones ni bloques de código formateados con tres comillas invertidas (\`\`\`) alrededor del resultado global. Entrega el Markdown en bruto.
3. Mantén los enlaces y referencias a imágenes (por ejemplo, 'images/imagen_x.png') si son válidos e importantes.`;

  const userPrompt = `Instrucciones del usuario: ${instructions}

Markdown original:
${currentMarkdown}`;

  const payload = {
    model: model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt }
    ]
  };

  const isOSeries = model.startsWith("o1") || model.startsWith("o3");
  if (!isOSeries) {
    payload.temperature = 0.3;
  }

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify(payload)
  });

  const data = await response.json().catch(() => ({}));
  if (data.error) {
    throw new Error(data.error.message || JSON.stringify(data.error));
  }

  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }

  let resultText = data.choices?.[0]?.message?.content;
  if (!resultText) throw new Error("No se obtuvo respuesta del modelo.");
  
  return cleanMarkdownCodeBlocks(resultText);
}

// Llamada HTTP a la API de OpenRouter
async function callOpenRouterAPI(apiKey, model, currentMarkdown, instructions) {
  console.log("Iniciando petición a OpenRouter. Modelo a enviar:", model);
  const url = "https://openrouter.ai/api/v1/chat/completions";
  const systemPrompt = `Eres un redactor profesional y experto en Markdown.
Tu tarea es modificar, corregir y formatear el contenido Markdown provisto según las instrucciones del usuario.
Reglas críticas:
1. Devuelve ÚNICAMENTE el código Markdown modificado.
2. NO incluyas explicaciones, introducciones ni bloques de código formateados con tres comillas invertidas (\`\`\`) alrededor del resultado global. Entrega el Markdown en bruto.
3. Mantén los enlaces y referencias a imágenes (por ejemplo, 'images/imagen_x.png') si son válidos e importantes.`;

  const userPrompt = `Instrucciones del usuario: ${instructions}

Markdown original:
${currentMarkdown}`;

  const combinedPrompt = `${systemPrompt}\n\n${userPrompt}`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`,
      "HTTP-Referer": "https://github.com/jq/extract-markdown-from-selection",
      "X-Title": "Selection Exporter Extension"
    },
    body: JSON.stringify({
      model: model,
      messages: [
        { role: "user", content: combinedPrompt }
      ],
      temperature: 0.3
    })
  });

  const data = await response.json().catch(() => ({}));
  if (data.error) {
    throw new Error(data.error.message || JSON.stringify(data.error));
  }

  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }

  let resultText = data.choices?.[0]?.message?.content;
  if (!resultText) throw new Error("No se obtuvo respuesta del modelo.");
  
  return cleanMarkdownCodeBlocks(resultText);
}

// Limpiar envoltorios de bloques de código markdown devueltos por los modelos
function cleanMarkdownCodeBlocks(text) {
  let cleaned = text.trim();
  if (cleaned.startsWith("```markdown")) {
    cleaned = cleaned.substring(11);
    if (cleaned.endsWith("```")) {
      cleaned = cleaned.substring(0, cleaned.length - 3);
    }
  } else if (cleaned.startsWith("```")) {
    cleaned = cleaned.substring(3);
    if (cleaned.endsWith("```")) {
      cleaned = cleaned.substring(0, cleaned.length - 3);
    }
  }
  return cleaned.trim();
}

// Aceptar propuesta generada por IA
function acceptAiProposal() {
  const proposedText = document.getElementById("ai-compare-proposed").value;
  if (!proposedText.trim()) {
    showToast("La propuesta no puede estar vacía.", "warning");
    return;
  }
  
  lastMarkdownBackup = rawMarkdownEditor.value;
  isCurated = true;
  curatedMarkdown = proposedText;
  
  renderMarkdown();
  
  document.getElementById("btn-undo-ai").classList.remove("hidden");
  document.getElementById("ai-drawer").classList.add("hidden");
  showToast("Propuesta de IA aplicada con éxito.", "success");
}

// Deshacer última curación aplicada por la IA
function undoAiCuration() {
  if (lastMarkdownBackup) {
    isCurated = true;
    curatedMarkdown = lastMarkdownBackup;
    renderMarkdown();
    
    lastMarkdownBackup = "";
    document.getElementById("btn-undo-ai").classList.add("hidden");
    showToast("Última curación de IA deshecha.", "info");
  }
}

// Mini Compilador de Markdown a HTML nativo para la vista previa
function parseMarkdownToHtml(md) {
  if (!md) return "";
  const lines = md.split("\n");
  let html = "";
  let inList = false;
  let inCodeBlock = false;
  let codeContent = [];

  for (let line of lines) {
    // 1. Detección de bloque de código
    if (line.trim().startsWith("```")) {
      if (inCodeBlock) {
        inCodeBlock = false;
        html += `<pre><code>${escapeHtml(codeContent.join("\n"))}</code></pre>`;
        codeContent = [];
      } else {
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeContent.push(line);
      continue;
    }

    let escapedLine = escapeHtml(line);

    // Encabezados
    if (escapedLine.startsWith("# ")) {
      escapedLine = `<h1>${escapedLine.substring(2)}</h1>`;
    } else if (escapedLine.startsWith("## ")) {
      escapedLine = `<h2>${escapedLine.substring(3)}</h2>`;
    } else if (escapedLine.startsWith("### ")) {
      escapedLine = `<h3>${escapedLine.substring(4)}</h3>`;
    } else if (escapedLine.startsWith("#### ")) {
      escapedLine = `<h4>${escapedLine.substring(5)}</h4>`;
    }
    // Citas (Blockquotes)
    else if (escapedLine.startsWith("&gt; ")) {
      escapedLine = `<blockquote>${escapedLine.substring(5)}</blockquote>`;
    }
    // Listas desordenadas
    else if (escapedLine.startsWith("- ") || escapedLine.startsWith("* ")) {
      if (!inList) {
        html += "<ul>";
        inList = true;
      }
      escapedLine = `<li>${escapedLine.substring(2)}</li>`;
    }
    // Saltos de línea y párrafos
    else {
      if (inList) {
        html += "</ul>";
        inList = false;
      }
      if (escapedLine.trim() === "") {
        escapedLine = "<br>";
      } else if (!escapedLine.startsWith("<h") && !escapedLine.startsWith("<block")) {
        escapedLine = `<p>${escapedLine}</p>`;
      }
    }

    // Estilos en línea: negrita, cursiva, enlaces, imágenes y código en línea
    escapedLine = escapedLine
      .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*(.*?)\*/g, "<em>$1</em>")
      .replace(/`(.*?)`/g, "<code>$1</code>")
      .replace(/!\[(.*?)\]\((.*?)\)/g, (match, alt, src) => {
        if (src.startsWith("images/")) {
          const filename = src.replace("images/", "");
          const imgObj = uniqueImages.find(img => img.filename === filename);
          if (imgObj) {
            return `<img src="${imgObj.originalUrl}" alt="${alt}">`;
          }
        }
        return `<img src="${src}" alt="${alt}">`;
      })
      .replace(/\[(.*?)\]\((.*?)\)/g, '<a href="$2" target="_blank">$1</a>');

    if (inList) {
      html += escapedLine;
    } else {
      html += escapedLine + "\n";
    }
  }

  if (inList) {
    html += "</ul>";
  }

  return html;
}
