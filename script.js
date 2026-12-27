
let files = [];

const API_URL = "http://127.0.0.1:5000";
const fileInput = document.getElementById("fileInput");

const ITERATIONS = 600000;

// FILE SELECTION
fileInput.addEventListener("change", function () {
  const file = this.files[0];

  document.getElementById("selectedFile").textContent =
    file ? file.name : "No file selected";
});

// NAVIGATION
function showPage(pageName) {
  document.querySelectorAll(".page").forEach(page => {
    page.classList.add("hidden");
  });

  document.getElementById(pageName).classList.remove("hidden");

  document.querySelectorAll(".nav").forEach(button => {
    button.classList.toggle(
      "active",
      button.dataset.page === pageName
    );
  });

  const titles = {
    dashboard: "Dashboard",
    upload: "Upload Files",
    encrypt: "Encryption",
    decrypt: "Decryption",
    files: "My Secure Files"
  };

  document.getElementById("pageTitle").textContent =
    titles[pageName];
}

document.querySelectorAll(".nav").forEach(button => {
  button.addEventListener("click", () => {
    showPage(button.dataset.page);
  });
});

// PASSWORD KEY GENERATION
async function deriveKey(password, salt) {
  const encoder = new TextEncoder();

  const passwordKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  );

  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: ITERATIONS,
      hash: "SHA-256"
    },
    passwordKey,
    {
      name: "AES-GCM",
      length: 256
    },
    false,
    ["encrypt", "decrypt"]
  );
}

// BINARY TO BASE64
function toBase64(bytes) {
  let binary = "";

  for (let i = 0; i < bytes.length; i += 32768) {
    binary += String.fromCharCode(
      ...bytes.subarray(i, i + 32768)
    );
  }

  return btoa(binary);
}

// BASE64 TO BINARY
function fromBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
}

// DOWNLOAD HELPER
function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = filename;

  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// CLOUD UPLOAD
async function uploadEncryptedPackage(blob, filename) {
  const formData = new FormData();

  formData.append("file", blob, filename);

  const response = await fetch(`${API_URL}/api/files`, {
    method: "POST",
    body: formData
  });

  const result = await response.json();

  if (!response.ok) {
    throw new Error(result.error || "Cloud upload failed");
  }

  return result.file;
}

// LOAD CLOUD FILES
async function loadCloudFiles() {
  try {
    const response = await fetch(`${API_URL}/api/files`);

    if (!response.ok) {
      throw new Error("Could not retrieve cloud files");
    }

    const result = await response.json();

    files = result.files.map(file => ({
      id: file.id,
      name: file.filename,
      size: file.file_size,
      encrypted: true,
      cloud: true
    }));

    updateDashboard();

  } catch (error) {
    console.error(error);
    alert("Cloud connection failed: " + error.message);
  }
}

// UPLOAD ORIGINAL FILE TO LOCAL QUEUE
function uploadFile() {
  const file = fileInput.files[0];

  if (!file) {
    alert("Please select a file first.");
    return;
  }

  files.push({
    name: file.name,
    size: file.size,
    encrypted: false,
    file
  });

  fileInput.value = "";

  document.getElementById("selectedFile").textContent =
    "No file selected";

  updateDashboard();
  showPage("encrypt");
}

// REAL AES-256-GCM ENCRYPTION + CLOUD UPLOAD
async function encryptFile() {
  const message = document.getElementById("encryptMessage");

  try {
    if (!crypto.subtle) {
      throw new Error("Open website through HTTPS or localhost.");
    }

    const index = document.getElementById("encryptSelect").value;
    const password = document.getElementById("encryptPassword").value;

    if (index === "") {
      throw new Error("Please select a file.");
    }

    if (password.length < 12) {
      throw new Error("Use a password with at least 12 characters.");
    }

    const selected = files[Number(index)];

    if (!selected || !selected.file) {
      throw new Error("Original file is unavailable.");
    }

    message.textContent = "Encrypting file...";

    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));

    const key = await deriveKey(password, salt);

    const originalData = await selected.file.arrayBuffer();

    const encryptedData = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      originalData
    );

    const encryptedPackage = {
      format: "SecureVault",
      version: 1,
      algorithm: "AES-256-GCM",
      kdf: "PBKDF2-SHA256",
      iterations: ITERATIONS,
      salt: toBase64(salt),
      iv: toBase64(iv),
      originalName: selected.name,
      ciphertext: toBase64(new Uint8Array(encryptedData))
    };

    const blob = new Blob(
      [JSON.stringify(encryptedPackage)],
      { type: "application/json" }
    );

    message.textContent = "Uploading encrypted file to cloud...";

    await uploadEncryptedPackage(
      blob,
      selected.name + ".svault"
    );

    selected.encrypted = true;
    selected.cloud = true;
    selected.file = null;

    message.textContent =
      "Success! Encrypted file uploaded to Supabase.";

    document.getElementById("encryptPassword").value = "";

    await loadCloudFiles();
    showPage("files");

  } catch (error) {
    message.textContent = "Error: " + error.message;
  }
}

// DOWNLOAD ENCRYPTED FILE FROM CLOUD
async function downloadCloudFile(fileId, filename) {
  try {
    const response = await fetch(
      `${API_URL}/api/files/${encodeURIComponent(fileId)}`
    );

    if (!response.ok) {
      throw new Error("Cloud download failed");
    }

    const blob = await response.blob();

    downloadFile(blob, filename);

  } catch (error) {
    alert(error.message);
  }
}

// DECRYPTION
async function decryptFile() {
  const message = document.getElementById("decryptMessage");

  try {
    if (!crypto.subtle) {
      throw new Error("Open website through HTTPS or localhost.");
    }

    const encryptedFile =
      document.getElementById("encryptedFileInput").files[0];

    const password =
      document.getElementById("decryptPassword").value;

    if (!encryptedFile) {
      throw new Error("Please select a .svault file.");
    }

    if (!password) {
      throw new Error("Enter your encryption password.");
    }

    message.textContent = "Decrypting...";

    const packageData = JSON.parse(await encryptedFile.text());

    if (
      packageData.format !== "SecureVault" ||
      packageData.version !== 1 ||
      packageData.algorithm !== "AES-256-GCM" ||
      packageData.kdf !== "PBKDF2-SHA256" ||
      packageData.iterations !== ITERATIONS
    ) {
      throw new Error("Invalid SecureVault file.");
    }

    const salt = fromBase64(packageData.salt);
    const iv = fromBase64(packageData.iv);
    const ciphertext = fromBase64(packageData.ciphertext);

    if (
      salt.length !== 16 ||
      iv.length !== 12 ||
      ciphertext.length < 16
    ) {
      throw new Error("Invalid encrypted file data.");
    }

    const key = await deriveKey(password, salt);

    const decryptedData = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      ciphertext
    );

    downloadFile(
      new Blob([decryptedData]),
      packageData.originalName || "decrypted-file"
    );

    message.textContent = "Success! File decrypted.";

    document.getElementById("decryptPassword").value = "";

  } catch (error) {
    message.textContent =
      "Decryption failed. Check your password or file.";
  }
}

// DELETE CLOUD FILE
async function deleteCloudFile(fileId) {
  if (!confirm("Delete this encrypted cloud file?")) {
    return;
  }

  try {
    const response = await fetch(
      `${API_URL}/api/files/${encodeURIComponent(fileId)}`,
      { method: "DELETE" }
    );

    if (!response.ok) {
      throw new Error("Delete failed");
    }

    await loadCloudFiles();

  } catch (error) {
    alert(error.message);
  }
}

// DASHBOARD
function updateDashboard() {
  const total = files.length;
  const encrypted = files.filter(file => file.encrypted).length;

  const storage = files.reduce(
    (sum, file) => sum + file.size,
    0
  );

  document.getElementById("totalFiles").textContent = total;
  document.getElementById("encryptedFiles").textContent = encrypted;

  document.getElementById("storageUsed").textContent =
    (storage / 1024).toFixed(2) + " KB";

  const fileHTML = files.length
    ? files.map(file => `
        <div class="file-row">
          <span>${escapeHTML(file.name)}</span>
          <span>${file.encrypted ? "Encrypted" : "Not encrypted"}</span>
          ${file.cloud ? `
            <button onclick="downloadCloudFile(
              '${escapeHTML(file.id)}',
              '${escapeHTML(file.name)}'
            )">Download</button>
            <button onclick="deleteCloudFile(
              '${escapeHTML(file.id)}'
            )">Delete</button>
          ` : ""}
        </div>
      `).join("")
    : "No files available.";

  document.getElementById("recentFiles").innerHTML = fileHTML;
  document.getElementById("allFiles").innerHTML = fileHTML;

  updateSelects();
}

// FILE DROPDOWN
function updateSelects() {
  const encryptSelect = document.getElementById("encryptSelect");

  encryptSelect.innerHTML =
    '<option value="">Select a file</option>';

  files.forEach((file, index) => {
    if (!file.encrypted && file.file) {
      const option = document.createElement("option");
      option.value = index;
      option.textContent = file.name;
      encryptSelect.appendChild(option);
    }
  });
}

// HTML ESCAPING
function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

// INITIAL LOAD
updateDashboard();
loadCloudFiles();
