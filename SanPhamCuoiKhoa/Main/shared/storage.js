(function (global) {
    "use strict";

    const DB_NAME = "DocShareLocalDB";
    const DB_VERSION = 1;
    const FILE_STORE = "files";

    const KEYS = {
        USERS: "docshare_users_v1",
        SESSION: "docshare_session_v1",
        POSTS: "docshare_posts_v1",
        CONTACTS: "docshare_contacts_v1",
        SEEDED: "docshare_seeded_v1",
        FILE_FALLBACK: "docshare_file_fallback_v1",
        LEGACY_USER: "userInfo"
    };

    const CATEGORIES = [
        "Học tập",
        "Công nghệ",
        "Kinh tế",
        "Kỹ năng",
        "Biểu mẫu",
        "Khác"
    ];

    const ACCEPTED_EXTENSIONS = new Set([
        "pdf", "doc", "docx", "xls", "xlsx", "csv",
        "ppt", "pptx", "txt", "md", "json",
        "png", "jpg", "jpeg", "webp", "gif", "svg", "zip"
    ]);

    const MAX_FILE_SIZE = 25 * 1024 * 1024;
    const MAX_FILES_PER_POST = 5;

    const AVATAR_COLORS = [
        "#6558d3", "#0367a6", "#008997", "#2e7d32", "#c25e00", "#8e24aa"
    ];

    let dbPromise = null;

    function uid(prefix) {
        return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    }

    function safeReadJSON(key, fallback) {
        try {
            const raw = global.localStorage.getItem(key);
            if (!raw) return fallback;
            return JSON.parse(raw);
        } catch (err) {
            return fallback;
        }
    }

    function safeWriteJSON(key, value) {
        try {
            global.localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch (err) {
            return false;
        }
    }

    function pickColor(seed) {
        let hash = 0;
        const text = String(seed || "");
        for (let i = 0; i < text.length; i += 1) {
            hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
        }
        return AVATAR_COLORS[hash % AVATAR_COLORS.length];
    }

    function getExtension(filename) {
        const parts = String(filename || "").toLowerCase().split(".");
        return parts.length > 1 ? parts.pop() : "";
    }

    function classifyFile(fileName, mimeType) {
        const ext = getExtension(fileName);
        const mime = String(mimeType || "").toLowerCase();
        if (ext === "pdf" || mime === "application/pdf") return "pdf";
        if (ext === "doc" || ext === "docx" || mime.includes("word")) return "word";
        if (ext === "xls" || ext === "xlsx" || ext === "csv" || mime.includes("sheet") || mime.includes("excel") || mime === "text/csv") return "excel";
        if (ext === "ppt" || ext === "pptx" || mime.includes("presentation") || mime.includes("powerpoint")) return "slide";
        if (["png", "jpg", "jpeg", "webp", "gif", "svg"].includes(ext) || mime.startsWith("image/")) return "image";
        if (["txt", "md", "json"].includes(ext) || mime.startsWith("text/") || mime === "application/json") return "text";
        if (["zip", "rar", "7z"].includes(ext) || mime.includes("zip")) return "archive";
        return "other";
    }

    function inferMimeType(fileName, currentType) {
        if (currentType) return currentType;
        const ext = getExtension(fileName);
        const map = {
            pdf: "application/pdf",
            doc: "application/msword",
            docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            xls: "application/vnd.ms-excel",
            xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            csv: "text/csv;charset=utf-8",
            ppt: "application/vnd.ms-powerpoint",
            pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            txt: "text/plain;charset=utf-8",
            md: "text/markdown;charset=utf-8",
            json: "application/json;charset=utf-8",
            png: "image/png",
            jpg: "image/jpeg",
            jpeg: "image/jpeg",
            webp: "image/webp",
            gif: "image/gif",
            svg: "image/svg+xml",
            zip: "application/zip"
        };
        return map[ext] || "application/octet-stream";
    }

    function formatBytes(bytes) {
        const num = Number(bytes) || 0;
        if (num < 1024) return `${num} B`;
        if (num < 1024 * 1024) return `${Math.max(1, Math.round(num / 1024))} KB`;
        return `${(num / (1024 * 1024)).toFixed(1)} MB`;
    }

    function openDatabase() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            if (!global.indexedDB) {
                reject(new Error("IndexedDB không khả dụng trên trình duyệt này."));
                return;
            }
            const req = global.indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = function (event) {
                const db = event.target.result;
                if (!db.objectStoreNames.contains(FILE_STORE)) {
                    db.createObjectStore(FILE_STORE, { keyPath: "fileId" });
                }
            };
            req.onsuccess = function (event) {
                resolve(event.target.result);
            };
            req.onerror = function () {
                reject(req.error || new Error("Không thể mở IndexedDB."));
            };
        });
        return dbPromise;
    }

    function blobToDataUrl(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        });
    }

    async function dataUrlToBlob(dataUrl) {
        const parts = String(dataUrl).split(",");
        const meta = parts[0] || "";
        const bstr = atob(parts[1] || "");
        const mimeMatch = meta.match(/data:([^;]+);/);
        const mime = mimeMatch ? mimeMatch[1] : "application/octet-stream";
        const bytes = new Uint8Array(bstr.length);
        for (let i = 0; i < bstr.length; i += 1) {
            bytes[i] = bstr.charCodeAt(i);
        }
        return new Blob([bytes], { type: mime });
    }

    async function saveFileBlob(fileId, fileOrBlob, meta) {
        const name = (meta && meta.name) || fileOrBlob.name || "tai-lieu";
        const mimeType = inferMimeType(name, (meta && meta.mimeType) || fileOrBlob.type);
        const blob = fileOrBlob instanceof Blob ? fileOrBlob : new Blob([fileOrBlob], { type: mimeType });

        try {
            const db = await openDatabase();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(FILE_STORE, "readwrite");
                const store = tx.objectStore(FILE_STORE);
                store.put({
                    fileId,
                    name,
                    mimeType,
                    size: blob.size,
                    blob,
                    savedAt: new Date().toISOString()
                });
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error || new Error("Lỗi lưu file vào IndexedDB"));
            });
            return true;
        } catch (err) {
            if (blob.size <= 1500 * 1024) {
                const fallbackMap = safeReadJSON(KEYS.FILE_FALLBACK, {});
                fallbackMap[fileId] = {
                    fileId,
                    name,
                    mimeType,
                    size: blob.size,
                    dataUrl: await blobToDataUrl(blob)
                };
                if (safeWriteJSON(KEYS.FILE_FALLBACK, fallbackMap)) {
                    return true;
                }
            }
            throw err;
        }
    }

    async function getFileRecord(fileId) {
        try {
            const db = await openDatabase();
            const record = await new Promise((resolve, reject) => {
                const tx = db.transaction(FILE_STORE, "readonly");
                const store = tx.objectStore(FILE_STORE);
                const req = store.get(fileId);
                req.onsuccess = () => resolve(req.result || null);
                req.onerror = () => reject(req.error);
            });
            if (record && record.blob) {
                return record;
            }
        } catch (err) {
            // Fall through to localStorage fallback
        }

        const fallbackMap = safeReadJSON(KEYS.FILE_FALLBACK, {});
        const fb = fallbackMap[fileId];
        if (fb && fb.dataUrl) {
            const blob = await dataUrlToBlob(fb.dataUrl);
            return {
                fileId: fb.fileId,
                name: fb.name,
                mimeType: fb.mimeType,
                size: blob.size,
                blob
            };
        }
        return null;
    }

    async function deleteFileBlob(fileId) {
        try {
            const db = await openDatabase();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(FILE_STORE, "readwrite");
                tx.objectStore(FILE_STORE).delete(fileId);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        } catch (err) {
            // ignore
        }
        const fallbackMap = safeReadJSON(KEYS.FILE_FALLBACK, {});
        if (fallbackMap[fileId]) {
            delete fallbackMap[fileId];
            safeWriteJSON(KEYS.FILE_FALLBACK, fallbackMap);
        }
    }

    function escapePdfText(str) {
        return String(str || "")
            .replace(/\\/g, "\\\\")
            .replace(/\(/g, "\\(")
            .replace(/\)/g, "\\)")
            .replace(/[^\x20-\x7E]/g, "?");
    }

    function buildSamplePdfBlob(title, lines) {
        const contentLines = [
            "BT",
            "/F1 16 Tf",
            "54 750 Td",
            `(${escapePdfText(title)}) Tj`,
            "/F1 11 Tf",
            "0 -28 Td"
        ];
        lines.forEach((line) => {
            contentLines.push(`(${escapePdfText(line)}) Tj`);
            contentLines.push("0 -18 Td");
        });
        contentLines.push("ET");
        const streamBody = contentLines.join("\n");

        const objects = [
            "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
            "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
            "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
            `4 0 obj\n<< /Length ${streamBody.length} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
            "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"
        ];

        let pdf = "%PDF-1.4\n";
        const offsets = [0];
        objects.forEach((obj) => {
            offsets.push(pdf.length);
            pdf += obj;
        });

        const xrefStart = pdf.length;
        pdf += `xref\n0 ${objects.length + 1}\n`;
        pdf += "0000000000 65535 f \n";
        for (let i = 1; i <= objects.length; i += 1) {
            pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
        }
        pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

        return new Blob([pdf], { type: "application/pdf" });
    }

    function getUsers() {
        const users = safeReadJSON(KEYS.USERS, []);
        const legacy = safeReadJSON(KEYS.LEGACY_USER, null);
        if (legacy && legacy.email && !users.some((u) => u.email.toLowerCase() === legacy.email.toLowerCase())) {
            users.push({
                id: uid("user"),
                name: legacy.name || legacy.email.split("@")[0],
                email: legacy.email,
                password: legacy.password,
                role: "user",
                bio: "Thành viên đã đăng ký",
                avatarColor: pickColor(legacy.email),
                createdAt: new Date().toISOString(),
                lastActiveAt: new Date().toISOString()
            });
            safeWriteJSON(KEYS.USERS, users);
        }
        return users;
    }

    function saveUsers(users) {
        return safeWriteJSON(KEYS.USERS, users);
    }

    function getSession() {
        return safeReadJSON(KEYS.SESSION, null);
    }

    function setSession(user) {
        if (!user) {
            global.localStorage.removeItem(KEYS.SESSION);
            return;
        }
        const sessionData = {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role || "user",
            avatarColor: user.avatarColor || pickColor(user.email),
            loggedInAt: new Date().toISOString()
        };
        safeWriteJSON(KEYS.SESSION, sessionData);
    }

    function logout() {
        global.localStorage.removeItem(KEYS.SESSION);
    }

    function registerUser(name, email, password) {
        const cleanName = String(name || "").trim();
        const cleanEmail = String(email || "").trim().toLowerCase();
        const cleanPassword = String(password || "").trim();

        if (!cleanName || !cleanEmail || !cleanPassword) {
            return { ok: false, error: "Vui lòng điền đầy đủ thông tin!" };
        }
        if (!cleanEmail.includes("@")) {
            return { ok: false, error: "Email không hợp lệ!" };
        }
        if (cleanEmail === "admin") {
            return { ok: false, error: "Tên tài khoản này dành cho quản trị viên." };
        }
        if (cleanPassword.length < 6) {
            return { ok: false, error: "Mật khẩu phải từ 6 ký tự trở lên!" };
        }

        const users = getUsers();
        if (users.some((u) => u.email.toLowerCase() === cleanEmail)) {
            return { ok: false, error: "Email này đã được đăng ký!" };
        }

        const now = new Date().toISOString();
        const newUser = {
            id: uid("user"),
            name: cleanName,
            email: cleanEmail,
            password: cleanPassword,
            role: "user",
            bio: "Thành viên cộng đồng chia sẻ tài liệu",
            avatarColor: pickColor(cleanEmail),
            createdAt: now,
            lastActiveAt: now
        };
        users.push(newUser);
        saveUsers(users);
        safeWriteJSON(KEYS.LEGACY_USER, {
            name: newUser.name,
            email: newUser.email,
            password: newUser.password
        });

        return { ok: true, user: newUser };
    }

    function authenticateUser(identifier, password) {
        const cleanId = String(identifier || "").trim();
        const cleanPassword = String(password || "").trim();

        if (!cleanId || !cleanPassword) {
            return { ok: false, error: "Vui lòng nhập đầy đủ thông tin!" };
        }

        if (cleanId.toLowerCase() === "admin" && cleanPassword === "admin") {
            const adminUser = {
                id: "admin",
                name: "Admin Quản trị",
                email: "admin",
                role: "admin",
                avatarColor: "#6558d3"
            };
            setSession(adminUser);
            return { ok: true, user: adminUser, redirect: "./../Main/main_admin/home_admin.html" };
        }

        const users = getUsers();
        const found = users.find((u) => u.email.toLowerCase() === cleanId.toLowerCase());
        if (!found) {
            return { ok: false, error: "Tài khoản không tồn tại. Vui lòng đăng ký!" };
        }
        if (found.password !== cleanPassword) {
            return { ok: false, error: "Tài khoản hoặc mật khẩu không chính xác!" };
        }

        found.lastActiveAt = new Date().toISOString();
        saveUsers(users);
        setSession(found);
        return { ok: true, user: found, redirect: "./../Main/main_home/home.html" };
    }

    function resetLocalPassword(email, newPassword) {
        const cleanEmail = String(email || "").trim().toLowerCase();
        const cleanPassword = String(newPassword || "").trim();
        if (!cleanEmail || !cleanPassword) {
            return { ok: false, error: "Vui lòng nhập email và mật khẩu mới." };
        }
        if (cleanEmail === "admin") {
            return { ok: false, error: "Tài khoản admin mặc định dùng mật khẩu: admin" };
        }
        if (cleanPassword.length < 6) {
            return { ok: false, error: "Mật khẩu mới phải từ 6 ký tự trở lên." };
        }
        const users = getUsers();
        const target = users.find((u) => u.email.toLowerCase() === cleanEmail);
        if (!target) {
            return { ok: false, error: "Không tìm thấy tài khoản với email này." };
        }
        target.password = cleanPassword;
        saveUsers(users);
        return { ok: true };
    }

    function getPosts() {
        const posts = safeReadJSON(KEYS.POSTS, []);
        return Array.isArray(posts) ? posts : [];
    }

    function savePosts(posts) {
        return safeWriteJSON(KEYS.POSTS, posts);
    }

    function validateFiles(fileList) {
        const incoming = Array.from(fileList || []);
        if (!incoming.length) {
            return { ok: false, error: "Vui lòng chọn ít nhất 1 file tài liệu." };
        }
        if (incoming.length > MAX_FILES_PER_POST) {
            return { ok: false, error: `Mỗi bài viết chỉ đính kèm tối đa ${MAX_FILES_PER_POST} file.` };
        }
        for (let i = 0; i < incoming.length; i += 1) {
            const f = incoming[i];
            const ext = getExtension(f.name);
            if (!ACCEPTED_EXTENSIONS.has(ext) && !String(f.type || "").startsWith("image/") && !String(f.type || "").startsWith("text/")) {
                return { ok: false, error: `Định dạng file "${f.name}" chưa được hỗ trợ.` };
            }
            if (f.size === 0) {
                return { ok: false, error: `File "${f.name}" đang rỗng (0 KB).` };
            }
            if (f.size > MAX_FILE_SIZE) {
                return { ok: false, error: `File "${f.name}" vượt quá giới hạn 25 MB.` };
            }
        }
        return { ok: true, files: incoming };
    }

    async function createPost(payload, rawFiles) {
        const session = getSession();
        if (!session) {
            return { ok: false, error: "Bạn cần đăng nhập để đăng bài tài liệu." };
        }

        const title = String(payload.title || "").trim();
        const description = String(payload.description || "").trim();
        const category = CATEGORIES.includes(payload.category) ? payload.category : "Học tập";
        const tags = String(payload.tags || "")
            .split(/[,#\s]+/)
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean)
            .slice(0, 6);

        if (!title) {
            return { ok: false, error: "Vui lòng nhập tiêu đề tài liệu." };
        }
        if (!description) {
            return { ok: false, error: "Vui lòng nhập mô tả ngắn cho bài viết." };
        }

        const check = validateFiles(rawFiles);
        if (!check.ok) {
            return check;
        }

        const attachments = [];
        try {
            for (let i = 0; i < check.files.length; i += 1) {
                const file = check.files[i];
                const fileId = uid("file");
                const mimeType = inferMimeType(file.name, file.type);
                await saveFileBlob(fileId, file, { name: file.name, mimeType });
                attachments.push({
                    fileId,
                    name: file.name,
                    size: file.size,
                    mimeType,
                    ext: getExtension(file.name) || "file",
                    kind: classifyFile(file.name, mimeType)
                });
            }
        } catch (err) {
            for (let j = 0; j < attachments.length; j += 1) {
                await deleteFileBlob(attachments[j].fileId);
            }
            return { ok: false, error: `Không thể lưu file vào trình duyệt: ${err.message || err}` };
        }

        const now = new Date().toISOString();
        const isAdmin = session.role === "admin";
        const newPost = {
            id: uid("post"),
            title,
            description,
            category,
            tags,
            authorId: session.id,
            authorName: session.name,
            authorEmail: session.email,
            authorColor: session.avatarColor || pickColor(session.email),
            status: isAdmin ? "approved" : "pending",
            rejectionReason: "",
            featured: false,
            likes: [],
            bookmarks: [],
            downloads: 0,
            views: 0,
            comments: [],
            attachments,
            createdAt: now,
            updatedAt: now,
            approvedAt: isAdmin ? now : null
        };

        const posts = getPosts();
        posts.unshift(newPost);
        savePosts(posts);

        return { ok: true, post: newPost };
    }

    function updatePostStatus(postId, status, reason) {
        const posts = getPosts();
        const target = posts.find((p) => p.id === postId);
        if (!target) return null;
        target.status = status;
        target.rejectionReason = status === "rejected" ? String(reason || "").trim() : "";
        target.updatedAt = new Date().toISOString();
        if (status === "approved") {
            target.approvedAt = target.updatedAt;
        }
        savePosts(posts);
        return target;
    }

    function toggleFeaturedPost(postId) {
        const posts = getPosts();
        const target = posts.find((p) => p.id === postId);
        if (!target) return null;
        const nextValue = !target.featured;
        posts.forEach((p) => {
            p.featured = p.id === postId ? nextValue : false;
        });
        savePosts(posts);
        return target;
    }

    async function deletePost(postId) {
        const posts = getPosts();
        const target = posts.find((p) => p.id === postId);
        if (!target) return false;
        const nextPosts = posts.filter((p) => p.id !== postId);
        savePosts(nextPosts);
        if (Array.isArray(target.attachments)) {
            for (let i = 0; i < target.attachments.length; i += 1) {
                await deleteFileBlob(target.attachments[i].fileId);
            }
        }
        return true;
    }

    function toggleLike(postId, userId) {
        if (!userId) return null;
        const posts = getPosts();
        const target = posts.find((p) => p.id === postId);
        if (!target) return null;
        if (!Array.isArray(target.likes)) target.likes = [];
        const idx = target.likes.indexOf(userId);
        if (idx >= 0) {
            target.likes.splice(idx, 1);
        } else {
            target.likes.push(userId);
        }
        savePosts(posts);
        return target;
    }

    function toggleBookmark(postId, userId) {
        if (!userId) return null;
        const posts = getPosts();
        const target = posts.find((p) => p.id === postId);
        if (!target) return null;
        if (!Array.isArray(target.bookmarks)) target.bookmarks = [];
        const idx = target.bookmarks.indexOf(userId);
        if (idx >= 0) {
            target.bookmarks.splice(idx, 1);
        } else {
            target.bookmarks.push(userId);
        }
        savePosts(posts);
        return target;
    }

    function addComment(postId, user, text) {
        const cleanText = String(text || "").trim();
        if (!user || !cleanText) return null;
        const posts = getPosts();
        const target = posts.find((p) => p.id === postId);
        if (!target) return null;
        if (!Array.isArray(target.comments)) target.comments = [];
        const comment = {
            id: uid("cmt"),
            authorId: user.id,
            authorName: user.name,
            authorColor: user.avatarColor || pickColor(user.email),
            text: cleanText,
            createdAt: new Date().toISOString()
        };
        target.comments.push(comment);
        savePosts(posts);
        return target;
    }

    function incrementDownload(postId) {
        const posts = getPosts();
        const target = posts.find((p) => p.id === postId);
        if (!target) return null;
        target.downloads = (target.downloads || 0) + 1;
        savePosts(posts);
        return target;
    }

    function incrementView(postId) {
        const posts = getPosts();
        const target = posts.find((p) => p.id === postId);
        if (!target) return null;
        target.views = (target.views || 0) + 1;
        savePosts(posts);
        return target;
    }

    function saveContactMessage(name, email, message) {
        const list = safeReadJSON(KEYS.CONTACTS, []);
        const item = {
            id: uid("msg"),
            name: String(name || "").trim(),
            email: String(email || "").trim(),
            message: String(message || "").trim(),
            createdAt: new Date().toISOString()
        };
        list.unshift(item);
        safeWriteJSON(KEYS.CONTACTS, list);
        return item;
    }

    function getContactMessages() {
        return safeReadJSON(KEYS.CONTACTS, []);
    }

    async function seedIfNeeded(forceReset) {
        const alreadySeeded = global.localStorage.getItem(KEYS.SEEDED) === "true";
        if (alreadySeeded && !forceReset) {
            return;
        }

        if (forceReset) {
            const existing = getPosts();
            for (let i = 0; i < existing.length; i += 1) {
                const atts = existing[i].attachments || [];
                for (let j = 0; j < atts.length; j += 1) {
                    await deleteFileBlob(atts[j].fileId);
                }
            }
        }

        const now = Date.now();
        const isoOffset = (minutesAgo) => new Date(now - minutesAgo * 60000).toISOString();

        const demoUsers = [
            {
                id: "user_minh",
                name: "Nguyễn Minh",
                email: "minh@docshare.local",
                password: "123456",
                role: "user",
                bio: "Sinh viên CNTT • Chia sẻ ghi chú Web & Frontend",
                avatarColor: "#6558d3",
                createdAt: isoOffset(4200),
                lastActiveAt: isoOffset(18)
            },
            {
                id: "user_linh",
                name: "Trần Linh",
                email: "linh@docshare.local",
                password: "123456",
                role: "user",
                bio: "Tổng hợp slide, biểu mẫu & dữ liệu học tập",
                avatarColor: "#008997",
                createdAt: isoOffset(3600),
                lastActiveAt: isoOffset(45)
            }
        ];

        const currentUsers = getUsers();
        demoUsers.forEach((du) => {
            if (!currentUsers.some((u) => u.email.toLowerCase() === du.email.toLowerCase())) {
                currentUsers.push(du);
            }
        });
        saveUsers(currentUsers);

        const existingPosts = forceReset ? [] : getPosts();
        if (existingPosts.length > 0 && !forceReset) {
            global.localStorage.setItem(KEYS.SEEDED, "true");
            return;
        }

        const pdf1Id = "seed_file_pdf_1";
        const csv2Id = "seed_file_csv_2";
        const md3Id = "seed_file_md_3";
        const svg3Id = "seed_file_svg_3";
        const pendingPdfId = "seed_file_pdf_4";

        const pdf1Blob = buildSamplePdfBlob("DocShare Local - Frontend Study Guide", [
            "Tai lieu huong dan luu tru tai lieu cuc bo khong can Backend.",
            "1. Su dung IndexedDB de luu file goc (PDF, Word, Excel, Anh).",
            "2. Su dung localStorage de luu thong tin bai viet, binh luan, luot thich.",
            "3. Ho tro mo truc tiep qua file:// tren trinh duyet.",
            "4. Tai khoan quan tri mac dinh: admin / admin."
        ]);

        const csvContent = [
            "STT,Hang muc,Nguoi phu trach,Trang thai,Tien do",
            "1,Giao dien trang Public,Nguyen Minh,Hoan thanh,100%",
            "2,Dang ky va Dang nhap Local,Nguyen Minh,Hoan thanh,100%",
            "3,Upload tai lieu IndexedDB,Tran Linh,Hoan thanh,100%",
            "4,Trang Duyet bai Admin,Admin,Dang hoat dong,100%"
        ].join("\n");
        const csv2Blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8" });

        const mdContent = [
            "# Ghi chú Kiến trúc Web Chạy Local (Không Backend)",
            "",
            "Ứng dụng này lưu **file tài liệu thật** trực tiếp trong trình duyệt bằng `IndexedDB`:",
            "- Không mất dữ liệu khi tải lại trang (F5).",
            "- Xem trước trực tiếp PDF, Ảnh, TXT, Markdown, CSV.",
            "- Tải xuống đúng tên file và định dạng ban đầu.",
            "",
            "## Quy trình duyệt bài",
            "1. Thành viên đăng nhập và đẩy bài viết kèm file tài liệu.",
            "2. Bài viết ở trạng thái **Chờ duyệt** cho tới khi Admin (`admin`/`admin`) phê duyệt.",
            "3. Sau khi duyệt, bài viết xuất hiện công khai tại trang Public và Trang chủ."
        ].join("\n");
        const md3Blob = new Blob([mdContent], { type: "text/markdown;charset=utf-8" });

        const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="420" viewBox="0 0 840 420">
  <rect width="840" height="420" rx="24" fill="#f7f8fc"/>
  <text x="420" y="54" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="22" font-weight="700" fill="#202538">Sơ đồ Lưu trữ Tài liệu Local (Không Backend)</text>
  <rect x="60" y="120" width="210" height="150" rx="18" fill="#ffffff" stroke="#d9dff0" stroke-width="2"/>
  <text x="165" y="175" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="16" font-weight="700" fill="#6558d3">1. Người dùng</text>
  <text x="165" y="205" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="13" fill="#5b657e">Kéo thả file + viết mô tả</text>
  <text x="165" y="228" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="13" fill="#5b657e">PDF, DOCX, XLSX, Ảnh</text>
  <path d="M280 195 L325 195" stroke="#6558d3" stroke-width="3" stroke-linecap="round"/>
  <rect x="335" y="120" width="210" height="150" rx="18" fill="#ffffff" stroke="#d9dff0" stroke-width="2"/>
  <text x="440" y="175" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="16" font-weight="700" fill="#0367a6">2. IndexedDB + Local</text>
  <text x="440" y="205" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="13" fill="#5b657e">Lưu file nhị phân thật</text>
  <text x="440" y="228" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="13" fill="#5b657e">Trạng thái: Chờ duyệt</text>
  <path d="M555 195 L600 195" stroke="#0367a6" stroke-width="3" stroke-linecap="round"/>
  <rect x="610" y="120" width="170" height="150" rx="18" fill="#6558d3"/>
  <text x="695" y="175" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="16" font-weight="700" fill="#ffffff">3. Admin Duyệt</text>
  <text x="695" y="205" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="13" fill="#eceaff">Xuất bản lên Public</text>
  <text x="695" y="228" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="13" fill="#eceaff">Xem trước &amp; Tải về</text>
  <text x="420" y="345" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="13" fill="#8d96a9">Hoạt động trực tiếp trên file:// hoặc localhost</text>
</svg>`;
        const svg3Blob = new Blob([svgContent], { type: "image/svg+xml" });

        const pendingPdfBlob = buildSamplePdfBlob("De Cuong On Tap Cuoi Khoa Web", [
            "Bai viet mau dang cho Admin phe duyet trong muc DUYET BAI VIET.",
            "Noi dung: HTML5 Semantic, CSS Grid Layout, DOM Events, LocalStorage.",
            "Ban co the bam Xem truoc hoac Duyet / Tu choi ngay tren trang Admin."
        ]);

        try {
            await saveFileBlob(pdf1Id, pdf1Blob, { name: "Cam_Nang_Frontend_Local.pdf", mimeType: "application/pdf" });
            await saveFileBlob(csv2Id, csv2Blob, { name: "Ke_Hoach_Du_An.csv", mimeType: "text/csv;charset=utf-8" });
            await saveFileBlob(md3Id, md3Blob, { name: "Kien_Truc_IndexedDB.md", mimeType: "text/markdown;charset=utf-8" });
            await saveFileBlob(svg3Id, svg3Blob, { name: "So_Do_Luu_Tru_Local.svg", mimeType: "image/svg+xml" });
            await saveFileBlob(pendingPdfId, pendingPdfBlob, { name: "De_Cuong_On_Tap_Cuoi_Khoa.pdf", mimeType: "application/pdf" });
        } catch (err) {
            // Keep metadata seeded even if storage fails
        }

        const seededPosts = [
            {
                id: "seed_post_1",
                title: "Cẩm nang Xây dựng Web Chia sẻ Tài liệu Chạy Local (PDF)",
                description: "Tổng hợp hướng dẫn lưu trữ file tài liệu trực tiếp trên trình duyệt bằng IndexedDB kết hợp LocalStorage, chạy ngay từ file HTML mà không cần backend hay server.",
                category: "Công nghệ",
                tags: ["frontend", "indexeddb", "local"],
                authorId: "user_minh",
                authorName: "Nguyễn Minh",
                authorEmail: "minh@docshare.local",
                authorColor: "#6558d3",
                status: "approved",
                rejectionReason: "",
                featured: true,
                likes: ["user_linh", "admin"],
                bookmarks: ["user_linh"],
                downloads: 24,
                views: 68,
                comments: [
                    {
                        id: "seed_cmt_1",
                        authorId: "user_linh",
                        authorName: "Trần Linh",
                        authorColor: "#008997",
                        text: "Tài liệu rất rõ ràng, mở PDF xem trước trực tiếp rất mượt!",
                        createdAt: isoOffset(95)
                    }
                ],
                attachments: [
                    {
                        fileId: pdf1Id,
                        name: "Cam_Nang_Frontend_Local.pdf",
                        size: pdf1Blob.size,
                        mimeType: "application/pdf",
                        ext: "pdf",
                        kind: "pdf"
                    }
                ],
                createdAt: isoOffset(180),
                updatedAt: isoOffset(180),
                approvedAt: isoOffset(160)
            },
            {
                id: "seed_post_2",
                title: "Bảng phân công & theo dõi tiến độ dự án cuối khóa (CSV)",
                description: "File bảng tính CSV mẫu theo dõi từng phân hệ: Trang Public, Đăng nhập/Đăng ký, Đăng tài liệu đính kèm và Quản trị duyệt bài.",
                category: "Kinh tế",
                tags: ["kế-hoạch", "csv", "quản-lý"],
                authorId: "user_linh",
                authorName: "Trần Linh",
                authorEmail: "linh@docshare.local",
                authorColor: "#008997",
                status: "approved",
                rejectionReason: "",
                featured: false,
                likes: ["user_minh"],
                bookmarks: [],
                downloads: 15,
                views: 39,
                comments: [],
                attachments: [
                    {
                        fileId: csv2Id,
                        name: "Ke_Hoach_Du_An.csv",
                        size: csv2Blob.size,
                        mimeType: "text/csv;charset=utf-8",
                        ext: "csv",
                        kind: "excel"
                    }
                ],
                createdAt: isoOffset(300),
                updatedAt: isoOffset(300),
                approvedAt: isoOffset(280)
            },
            {
                id: "seed_post_3",
                title: "Ghi chú Kiến trúc Lưu trữ & Sơ đồ luồng duyệt tài liệu",
                description: "Bài viết đính kèm đồng thời ghi chú Markdown và sơ đồ SVG giải thích luồng từ lúc thành viên tải file lên đến khi Admin duyệt và công bố lên trang Public.",
                category: "Học tập",
                tags: ["kiến-trúc", "markdown", "svg"],
                authorId: "user_minh",
                authorName: "Nguyễn Minh",
                authorEmail: "minh@docshare.local",
                authorColor: "#6558d3",
                status: "approved",
                rejectionReason: "",
                featured: false,
                likes: ["user_minh", "user_linh"],
                bookmarks: ["user_minh"],
                downloads: 19,
                views: 51,
                comments: [],
                attachments: [
                    {
                        fileId: md3Id,
                        name: "Kien_Truc_IndexedDB.md",
                        size: md3Blob.size,
                        mimeType: "text/markdown;charset=utf-8",
                        ext: "md",
                        kind: "text"
                    },
                    {
                        fileId: svg3Id,
                        name: "So_Do_Luu_Tru_Local.svg",
                        size: svg3Blob.size,
                        mimeType: "image/svg+xml",
                        ext: "svg",
                        kind: "image"
                    }
                ],
                createdAt: isoOffset(540),
                updatedAt: isoOffset(540),
                approvedAt: isoOffset(520)
            },
            {
                id: "seed_post_4",
                title: "Đề cương ôn tập cuối khóa HTML, CSS Grid & JavaScript",
                description: "Tổng hợp câu hỏi ôn tập và bài tập thực hành cuối khóa. Bài viết đang ở hàng đợi để Admin kiểm tra và phê duyệt lên trang chủ.",
                category: "Học tập",
                tags: ["ôn-tập", "html-css", "javascript"],
                authorId: "user_linh",
                authorName: "Trần Linh",
                authorEmail: "linh@docshare.local",
                authorColor: "#008997",
                status: "pending",
                rejectionReason: "",
                featured: false,
                likes: [],
                bookmarks: [],
                downloads: 0,
                views: 2,
                comments: [],
                attachments: [
                    {
                        fileId: pendingPdfId,
                        name: "De_Cuong_On_Tap_Cuoi_Khoa.pdf",
                        size: pendingPdfBlob.size,
                        mimeType: "application/pdf",
                        ext: "pdf",
                        kind: "pdf"
                    }
                ],
                createdAt: isoOffset(25),
                updatedAt: isoOffset(25),
                approvedAt: null
            }
        ];

        savePosts(seededPosts);
        global.localStorage.setItem(KEYS.SEEDED, "true");
    }

    global.DocShareStorage = {
        CATEGORIES,
        ACCEPTED_EXTENSIONS,
        MAX_FILE_SIZE,
        MAX_FILES_PER_POST,
        formatBytes,
        getExtension,
        classifyFile,
        pickColor,
        getUsers,
        getSession,
        setSession,
        logout,
        registerUser,
        authenticateUser,
        resetLocalPassword,
        getPosts,
        savePosts,
        validateFiles,
        createPost,
        updatePostStatus,
        toggleFeaturedPost,
        deletePost,
        toggleLike,
        toggleBookmark,
        addComment,
        incrementDownload,
        incrementView,
        getFileRecord,
        saveContactMessage,
        getContactMessages,
        seedIfNeeded
    };
})(window);
