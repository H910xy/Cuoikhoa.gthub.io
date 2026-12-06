(function (global) {
    "use strict";

    const S = global.DocShareStorage;
    if (!S) {
        return;
    }

    const FILE_LABELS = {
        pdf: "PDF",
        word: "DOC",
        excel: "XLS",
        slide: "PPT",
        text: "TXT",
        image: "IMG",
        archive: "ZIP",
        other: "FILE"
    };

    const STATUS_LABELS = {
        approved: "Đã duyệt",
        pending: "Chờ duyệt",
        rejected: "Từ chối"
    };

    const state = {
        mode: "public",
        activeTab: "home",
        searchQuery: "",
        categoryFilter: "all",
        typeFilter: "all",
        authorFilter: "all",
        sortBy: "newest",
        adminFilter: "pending",
        composerOpen: false,
        draftTitle: "",
        draftCategory: "Học tập",
        draftTags: "",
        draftDescription: "",
        pendingFiles: [],
        rejectingPostId: null,
        confirmDeleteId: null,
        confirmReset: false,
        modalPostId: null,
        modalFileId: null,
        activePreviewUrl: null
    };

    let toastTimer = null;

    function escapeHtml(str) {
        return String(str == null ? "" : str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function initials(name) {
        const parts = String(name || "U").trim().split(/\s+/);
        if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
        return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }

    function formatTime(iso) {
        if (!iso) return "";
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) return "";
        const diffMin = Math.floor((Date.now() - date.getTime()) / 60000);
        if (diffMin < 1) return "Vừa xong";
        if (diffMin < 60) return `${diffMin} phút trước`;
        const diffHours = Math.floor(diffMin / 60);
        if (diffHours < 24) return `${diffHours} giờ trước`;
        return date.toLocaleDateString("vi-VN", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric"
        });
    }

    function showToast(message, type) {
        const prev = document.getElementById("app-toast");
        if (prev) prev.remove();
        clearTimeout(toastTimer);

        const el = document.createElement("div");
        el.id = "app-toast";
        el.className = `app-toast${type ? ` app-toast--${type}` : ""}`;
        el.textContent = message;
        document.body.appendChild(el);

        toastTimer = setTimeout(() => {
            el.remove();
        }, 3200);
    }

    function revokeActivePreview() {
        if (state.activePreviewUrl) {
            URL.revokeObjectURL(state.activePreviewUrl);
            state.activePreviewUrl = null;
        }
    }

    function getLoginUrl() {
        return "./../../Login/login.html";
    }

    function getPublicUrl() {
        return "./../main_public/main_public.html";
    }

    function getHomeUrl() {
        return "./../main_home/home.html";
    }

    function getAdminUrl() {
        return "./../main_admin/home_admin.html";
    }

    function canAuthorUpload(session) {
        if (!session) return false;
        if (state.mode === "home") return true;
        if (state.mode === "admin") return session.role === "admin";
        return false;
    }

    function filterAndSortPosts(posts) {
        const q = state.searchQuery.trim().toLowerCase();
        const filtered = posts.filter((post) => {
            if (state.categoryFilter !== "all" && post.category !== state.categoryFilter) {
                return false;
            }
            if (state.authorFilter !== "all" && post.authorId !== state.authorFilter) {
                return false;
            }
            if (state.typeFilter !== "all") {
                const atts = post.attachments || [];
                if (!atts.some((a) => a.kind === state.typeFilter)) {
                    return false;
                }
            }
            if (q) {
                const hay = [
                    post.title,
                    post.description,
                    post.category,
                    post.authorName,
                    (post.tags || []).join(" "),
                    (post.attachments || []).map((a) => a.name).join(" ")
                ]
                    .join(" ")
                    .toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        return filtered.slice().sort((a, b) => {
            if (state.sortBy === "downloads") {
                return (b.downloads || 0) - (a.downloads || 0);
            }
            if (state.sortBy === "likes") {
                return (b.likes ? b.likes.length : 0) - (a.likes ? a.likes.length : 0);
            }
            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        });
    }

    function renderAttachmentChip(postId, att, showActions) {
        const badgeText = FILE_LABELS[att.kind] || att.ext.toUpperCase();
        const actionsHtml = showActions
            ? `
                <div class="attachment-item__actions">
                    <button type="button" class="btn-secondary btn-sm" data-action="preview" data-post-id="${escapeHtml(postId)}" data-file-id="${escapeHtml(att.fileId)}">Xem trước</button>
                    <button type="button" class="btn-primary btn-sm" data-action="download" data-post-id="${escapeHtml(postId)}" data-file-id="${escapeHtml(att.fileId)}">Tải xuống</button>
                </div>
            `
            : "";
        return `
            <div class="attachment-item">
                <div class="attachment-item__left">
                    <span class="file-badge file-badge--${escapeHtml(att.kind)}">${escapeHtml(badgeText)}</span>
                    <div class="flex-column" style="gap:2px;">
                        <span class="attachment-item__name" title="${escapeHtml(att.name)}">${escapeHtml(att.name)}</span>
                        <span class="attachment-item__size">${escapeHtml(S.formatBytes(att.size))} · .${escapeHtml(att.ext)}</span>
                    </div>
                </div>
                ${actionsHtml}
            </div>
        `;
    }

    function renderPostCard(post, session, options) {
        const opts = options || {};
        const likes = Array.isArray(post.likes) ? post.likes : [];
        const bookmarks = Array.isArray(post.bookmarks) ? post.bookmarks : [];
        const comments = Array.isArray(post.comments) ? post.comments : [];
        const isLiked = session && likes.includes(session.id);
        const isSaved = session && bookmarks.includes(session.id);
        const isOwner = session && post.authorId === session.id;
        const isAdmin = session && session.role === "admin";
        const canDelete = (state.mode === "admin" && isAdmin) || (isOwner && state.mode === "home");

        const showStatus = opts.showStatus || state.mode === "admin" || state.activeTab === "mine";
        const statusPill = showStatus
            ? `<span class="status-pill status-pill--${escapeHtml(post.status)}">${escapeHtml(STATUS_LABELS[post.status] || post.status)}</span>`
            : "";

        const featuredPill = post.featured
            ? `<span class="status-pill status-pill--category">★ Nổi bật</span>`
            : "";

        const tagsHtml = (post.tags || []).length
            ? `<div class="tag-row">${post.tags.map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`).join("")}</div>`
            : "";

        const attachmentsHtml = (post.attachments || [])
            .map((att) => renderAttachmentChip(post.id, att, true))
            .join("");

        const rejectHtml = post.status === "rejected" && post.rejectionReason
            ? `<div class="rejection-note"><strong>Lý do từ chối:</strong> ${escapeHtml(post.rejectionReason)}</div>`
            : "";

        let adminBar = "";
        if (opts.moderation && state.mode === "admin" && isAdmin) {
            const approveBtn = post.status !== "approved"
                ? `<button type="button" class="btn-secondary btn-sm btn-success" data-action="approve-post" data-post-id="${escapeHtml(post.id)}">✓ Duyệt bài</button>`
                : "";
            const rejectToggleBtn = post.status !== "rejected"
                ? `<button type="button" class="btn-secondary btn-sm btn-danger" data-action="open-reject" data-post-id="${escapeHtml(post.id)}">✕ Từ chối</button>`
                : "";
            const featureBtn = post.status === "approved"
                ? `<button type="button" class="btn-secondary btn-sm btn-accent-soft" data-action="toggle-feature" data-post-id="${escapeHtml(post.id)}">${post.featured ? "Bỏ ghim nổi bật" : "★ Ghim Featured"}</button>`
                : "";
            const deleteBtn = `<button type="button" class="btn-secondary btn-sm btn-danger" data-action="delete-post" data-post-id="${escapeHtml(post.id)}">${state.confirmDeleteId === post.id ? "Xác nhận xóa?" : "Xóa"}</button>`;

            const rejectBox = state.rejectingPostId === post.id
                ? `
                    <div class="flex-row" style="width:100%; margin-top:8px;">
                        <input type="text" class="field-input" id="reject-reason-input" placeholder="Nhập lý do từ chối (tùy chọn)..." />
                        <button type="button" class="btn-secondary btn-sm btn-danger" data-action="confirm-reject" data-post-id="${escapeHtml(post.id)}">Xác nhận</button>
                        <button type="button" class="btn-secondary btn-sm" data-action="cancel-reject">Hủy</button>
                    </div>
                `
                : "";

            adminBar = `<div class="admin-actions-bar">${approveBtn}${rejectToggleBtn}${featureBtn}${deleteBtn}${rejectBox}</div>`;
        } else if (canDelete) {
            adminBar = `
                <div class="admin-actions-bar">
                    <button type="button" class="btn-secondary btn-sm btn-danger" data-action="delete-post" data-post-id="${escapeHtml(post.id)}">${state.confirmDeleteId === post.id ? "Bấm lần nữa để xóa" : "Xóa bài"}</button>
                </div>
            `;
        }

        return `
            <article class="doc-card">
                <div class="doc-card__header">
                    <div class="doc-card__author">
                        <span class="avatar-badge" style="background:${escapeHtml(post.authorColor || "#6558d3")}">${escapeHtml(initials(post.authorName))}</span>
                        <div>
                            <div class="doc-card__author-name">${escapeHtml(post.authorName)}</div>
                            <div class="doc-card__time">${escapeHtml(formatTime(post.createdAt))}</div>
                        </div>
                    </div>
                    <div class="doc-card__badges">
                        <span class="status-pill status-pill--category">${escapeHtml(post.category)}</span>
                        ${statusPill}
                        ${featuredPill}
                    </div>
                </div>
                <h4 class="doc-card__title" data-action="open-detail" data-post-id="${escapeHtml(post.id)}">${escapeHtml(post.title)}</h4>
                <p class="doc-card__desc">${escapeHtml(post.description)}</p>
                ${tagsHtml}
                <div class="attachment-list">${attachmentsHtml}</div>
                ${rejectHtml}
                ${adminBar}
                <div class="doc-card__footer">
                    <div class="doc-card__reactions">
                        <button type="button" class="reaction-btn${isLiked ? " is-active" : ""}" data-action="like" data-post-id="${escapeHtml(post.id)}">♥ Thích (${likes.length})</button>
                        <button type="button" class="reaction-btn${isSaved ? " is-active" : ""}" data-action="bookmark" data-post-id="${escapeHtml(post.id)}">★ Lưu (${bookmarks.length})</button>
                        <button type="button" class="reaction-btn" data-action="open-detail" data-post-id="${escapeHtml(post.id)}">💬 Bình luận (${comments.length})</button>
                    </div>
                    <div class="doc-card__stats">
                        <span>👁 ${post.views || 0}</span>
                        <span>⬇ ${post.downloads || 0} lượt tải</span>
                    </div>
                </div>
            </article>
        `;
    }

    function renderHeader(session, pendingCount) {
        const headerEl = document.getElementById("box-header");
        if (!headerEl) return;

        let subtitle = "Kho chia sẻ tài liệu chạy trực tiếp trên trình duyệt (Local)";
        if (state.mode === "home") {
            subtitle = "Trang thành viên • Đăng bài viết & đính kèm tài liệu không cần Backend";
        } else if (state.mode === "admin") {
            subtitle = `Trang quản trị • ${pendingCount} bài viết đang chờ phê duyệt`;
        }

        let actionsHtml = "";
        if (session) {
            const roleLabel = session.role === "admin" ? "Quản trị viên" : "Thành viên";
            const switchBtn = session.role === "admin" && state.mode !== "admin"
                ? `<button type="button" class="btn-secondary btn-sm" onclick="window.location.href='${getAdminUrl()}'">Trang Admin</button>`
                : (session.role !== "admin" && state.mode === "public"
                    ? `<button type="button" class="btn-secondary btn-sm" onclick="window.location.href='${getHomeUrl()}'">Trang của tôi</button>`
                    : "");

            const uploadBtn = canAuthorUpload(session)
                ? `<button type="button" class="btn-secondary btn-sm btn-accent-soft" data-action="toggle-composer">+ Đẩy tài liệu</button>`
                : "";

            actionsHtml = `
                <div class="user-pill">
                    <span class="avatar-badge" style="background:${escapeHtml(session.avatarColor || "#6558d3")}">${escapeHtml(initials(session.name))}</span>
                    <div class="user-pill__info">
                        <span class="user-pill__name">${escapeHtml(session.name)}</span>
                        <span class="user-pill__role">${escapeHtml(roleLabel)}</span>
                    </div>
                </div>
                ${uploadBtn}
                ${switchBtn}
                <button type="button" class="btn-primary" data-action="logout">Log Out</button>
            `;
        } else {
            actionsHtml = `
                <button type="button" class="btn-primary" onclick="window.location.href='${getLoginUrl()}'">Log In</button>
            `;
        }

        headerEl.innerHTML = `
            <div class="brand-group">
                <div class="brand-logo">DS</div>
                <div class="brand-meta">
                    <h1 class="brand-title">DocShare Local</h1>
                    <p class="brand-sub">${escapeHtml(subtitle)}</p>
                </div>
            </div>
            <div class="header-actions">${actionsHtml}</div>
        `;
    }

    function renderNav(session, posts) {
        const navEl = document.getElementById("box-nav");
        if (!navEl) return;

        const pendingCount = posts.filter((p) => p.status === "pending").length;
        const approvedCount = posts.filter((p) => p.status === "approved").length;

        const tabs = [
            { id: "home", label: "Trang chủ" },
            { id: "posts", label: "Bài viết" }
        ];

        if (state.mode === "home" && session) {
            const myCount = posts.filter((p) => p.authorId === session.id).length;
            tabs.push({ id: "mine", label: `Tài liệu của tôi (${myCount})` });
            tabs.push({ id: "saved", label: "Đã lưu" });
        }

        if (state.mode === "admin") {
            const badge = pendingCount > 0 ? `<span class="nav-badge">${pendingCount}</span>` : "";
            tabs.push({ id: "review", label: `DUYỆT BÀI VIẾT ${badge}`, rawHtml: true });
        }

        tabs.push({ id: "contact", label: "Liên hệ" });

        const listHtml = tabs
            .map((t) => {
                const activeCls = state.activeTab === t.id ? "active" : "";
                const labelHtml = t.rawHtml ? t.label : escapeHtml(t.label);
                return `<li><a href="#${t.id}" class="${activeCls}" data-action="switch-tab" data-tab="${t.id}">${labelHtml}</a></li>`;
            })
            .join("");

        navEl.innerHTML = `
            <h2 class="box-label" id="magazine-nav-title">NAV</h2>
            <nav aria-label="Điều hướng chính">
                <ul class="list-reset nav-list">${listHtml}</ul>
            </nav>
            <span class="flex-spacer" aria-hidden="true"></span>
            <span class="nav-meta-pill">📚 ${approvedCount} tài liệu công khai · IndexedDB Local</span>
        `;
    }

    function renderLeftSidebar(posts, users) {
        const leftEl = document.getElementById("box-sidebar-left");
        if (!leftEl) return;

        const approvedPosts = posts.filter((p) => p.status === "approved");
        const isAdminPage = state.mode === "admin";

        if (isAdminPage) {
            const itemsHtml = users.length
                ? users
                    .map((u) => {
                        const userPosts = posts.filter((p) => p.authorId === u.id);
                        const pending = userPosts.filter((p) => p.status === "pending").length;
                        const selected = state.authorFilter === u.id ? " is-selected" : "";
                        return `
                            <li>
                                <article class="article-item${selected}" data-action="filter-author" data-author-id="${escapeHtml(u.id)}">
                                    <span class="avatar-badge avatar-badge--lg" style="background:${escapeHtml(u.avatarColor || "#6558d3")}">${escapeHtml(initials(u.name))}</span>
                                    <div class="flex-column">
                                        <span class="side-item-title">${escapeHtml(u.name)}</span>
                                        <span class="side-item-sub">${userPosts.length} bài · ${pending} chờ duyệt</span>
                                    </div>
                                </article>
                            </li>
                        `;
                    })
                    .join("")
                : `<li><p class="side-item-sub">Chưa có thành viên nào đăng ký.</p></li>`;

            leftEl.innerHTML = `
                <h2 class="box-label" id="magazine-left-title">NGƯỜI HOẠT ĐỘNG</h2>
                <ul class="list-reset article-list">${itemsHtml}</ul>
                <div class="sidebar-section">
                    <h3 class="box-label" style="margin-bottom:10px;">DANH MỤC</h3>
                    ${renderCategoryButtons(posts)}
                </div>
            `;
            return;
        }

        const authorsMap = new Map();
        users.forEach((u) => {
            authorsMap.set(u.id, {
                id: u.id,
                name: u.name,
                color: u.avatarColor || S.pickColor(u.email),
                bio: u.bio || "Thành viên",
                count: 0
            });
        });
        approvedPosts.forEach((p) => {
            const existing = authorsMap.get(p.authorId) || {
                id: p.authorId,
                name: p.authorName,
                color: p.authorColor || "#6558d3",
                bio: "Tác giả tài liệu",
                count: 0
            };
            existing.count += 1;
            authorsMap.set(p.authorId, existing);
        });

        const friendsHtml = Array.from(authorsMap.values())
            .sort((a, b) => b.count - a.count)
            .map((author) => {
                const selected = state.authorFilter === author.id ? " is-selected" : "";
                return `
                    <li>
                        <article class="article-item${selected}" data-action="filter-author" data-author-id="${escapeHtml(author.id)}">
                            <span class="avatar-badge avatar-badge--lg" style="background:${escapeHtml(author.color)}">${escapeHtml(initials(author.name))}</span>
                            <div class="flex-column">
                                <span class="side-item-title">${escapeHtml(author.name)}</span>
                                <span class="side-item-sub">${author.count} tài liệu đã duyệt</span>
                            </div>
                        </article>
                    </li>
                `;
            })
            .join("");

        leftEl.innerHTML = `
            <h2 class="box-label" id="magazine-left-title">BẠN BÈ &amp; TÁC GIẢ</h2>
            <ul class="list-reset article-list">${friendsHtml}</ul>
            <div class="sidebar-section">
                <h3 class="box-label" style="margin-bottom:10px;">DANH MỤC</h3>
                ${renderCategoryButtons(approvedPosts)}
            </div>
        `;
    }

    function renderCategoryButtons(posts) {
        const counts = {};
        posts.forEach((p) => {
            counts[p.category] = (counts[p.category] || 0) + 1;
        });

        const allBtn = `
            <button type="button" class="category-btn${state.categoryFilter === "all" ? " is-active" : ""}" data-action="filter-category" data-category="all">
                <span>Tất cả danh mục</span>
                <span class="category-count">${posts.length}</span>
            </button>
        `;
        const catBtns = S.CATEGORIES.map((cat) => `
            <button type="button" class="category-btn${state.categoryFilter === cat ? " is-active" : ""}" data-action="filter-category" data-category="${escapeHtml(cat)}">
                <span>${escapeHtml(cat)}</span>
                <span class="category-count">${counts[cat] || 0}</span>
            </button>
        `).join("");

        return `<div class="category-list">${allBtn}${catBtns}</div>`;
    }

    function renderRightSidebar(posts) {
        const rightEl = document.getElementById("box-sidebar-right");
        if (!rightEl) return;

        const approved = posts.filter((p) => p.status === "approved");
        const trending = approved
            .slice()
            .sort((a, b) => {
                const scoreB = (b.downloads || 0) * 2 + (b.likes ? b.likes.length : 0) * 2 + (b.views || 0) * 0.2;
                const scoreA = (a.downloads || 0) * 2 + (a.likes ? a.likes.length : 0) * 2 + (a.views || 0) * 0.2;
                return scoreB - scoreA;
            })
            .slice(0, 4);

        const totalDownloads = posts.reduce((sum, p) => sum + (p.downloads || 0), 0);
        const totalFiles = posts.reduce((sum, p) => sum + (p.attachments ? p.attachments.length : 0), 0);

        const trendingHtml = trending.length
            ? trending
                .map((post) => {
                    const firstAtt = (post.attachments || [])[0];
                    const kind = firstAtt ? firstAtt.kind : "other";
                    const label = firstAtt ? (FILE_LABELS[kind] || firstAtt.ext.toUpperCase()) : "DOC";
                    return `
                        <li>
                            <article class="article-item" data-action="open-detail" data-post-id="${escapeHtml(post.id)}">
                                <span class="file-badge file-badge--${escapeHtml(kind)}">${escapeHtml(label)}</span>
                                <div class="flex-column">
                                    <span class="side-item-title">${escapeHtml(post.title)}</span>
                                    <span class="side-item-sub">⬇ ${post.downloads || 0} tải · ♥ ${post.likes ? post.likes.length : 0}</span>
                                </div>
                            </article>
                        </li>
                    `;
                })
                .join("")
            : `<li><p class="side-item-sub">Chưa có tài liệu nổi bật.</p></li>`;

        rightEl.innerHTML = `
            <h2 class="box-label" id="magazine-right-title">TRENDING</h2>
            <ul class="list-reset article-list">${trendingHtml}</ul>
            <div class="sidebar-section">
                <h3 class="box-label" style="margin-bottom:10px;">THỐNG KÊ LOCAL</h3>
                <div class="stats-mini-grid">
                    <div class="stat-mini-box">
                        <strong>${approved.length}</strong>
                        <span>Bài đã duyệt</span>
                    </div>
                    <div class="stat-mini-box">
                        <strong>${totalFiles}</strong>
                        <span>File đính kèm</span>
                    </div>
                    <div class="stat-mini-box">
                        <strong>${totalDownloads}</strong>
                        <span>Lượt tải về</span>
                    </div>
                    <div class="stat-mini-box">
                        <strong>100%</strong>
                        <span>Không Backend</span>
                    </div>
                </div>
            </div>
        `;
    }

    function renderComposerHtml(session) {
        if (!canAuthorUpload(session)) return "";

        const isAdmin = session.role === "admin";
        const selectedFilesHtml = state.pendingFiles.length
            ? state.pendingFiles
                .map((file, idx) => {
                    const ext = S.getExtension(file.name) || "file";
                    const kind = S.classifyFile(file.name, file.type);
                    const badge = FILE_LABELS[kind] || ext.toUpperCase();
                    return `
                        <div class="selected-file-row">
                            <div class="selected-file-row__info">
                                <span class="file-badge file-badge--${escapeHtml(kind)}">${escapeHtml(badge)}</span>
                                <span class="selected-file-row__name">${escapeHtml(file.name)}</span>
                                <span class="attachment-item__size">${escapeHtml(S.formatBytes(file.size))}</span>
                            </div>
                            <button type="button" class="btn-secondary btn-sm btn-danger" data-action="remove-pending-file" data-file-idx="${idx}">Bỏ</button>
                        </div>
                    `;
                })
                .join("")
            : "";

        const categoriesOpts = S.CATEGORIES
            .map((cat) => `<option value="${escapeHtml(cat)}"${state.draftCategory === cat ? " selected" : ""}>${escapeHtml(cat)}</option>`)
            .join("");

        return `
            <section class="composer-card" aria-label="Đăng bài viết kèm tài liệu">
                <div class="composer-card__head">
                    <div>
                        <h3 class="composer-card__title">Đẩy bài viết &amp; tài liệu lên (Local IndexedDB)</h3>
                        <p class="composer-card__subtitle">${isAdmin ? "Tài khoản Admin: bài đăng sẽ được duyệt và xuất bản ngay." : "Bài đăng sẽ được lưu cục bộ và gửi Admin phê duyệt trước khi hiển thị công khai."}</p>
                    </div>
                    <button type="button" class="btn-secondary btn-sm" data-action="toggle-composer">
                        ${state.composerOpen ? "Thu gọn" : "Mở biểu mẫu đăng bài"}
                    </button>
                </div>
                <form class="composer-form${state.composerOpen ? "" : " is-collapsed"}" id="composer-form">
                    <div class="form-grid-2">
                        <input type="text" class="field-input" id="post-title" value="${escapeHtml(state.draftTitle)}" placeholder="Tiêu đề tài liệu / bài viết *" required />
                        <select class="field-select" id="post-category">${categoriesOpts}</select>
                    </div>
                    <input type="text" class="field-input" id="post-tags" value="${escapeHtml(state.draftTags)}" placeholder="Thẻ tag (cách nhau bằng dấu phẩy, ví dụ: on-tap, pdf, bao-cao)" />
                    <textarea class="field-textarea" id="post-description" placeholder="Mô tả nội dung tài liệu, ghi chú cho người đọc... *" required>${escapeHtml(state.draftDescription)}</textarea>
                    <label class="dropzone-box" id="composer-dropzone">
                        <span class="dropzone-box__title">Kéo thả file tài liệu vào đây hoặc bấm để chọn file</span>
                        <span class="dropzone-box__hint">Hỗ trợ PDF, DOC/DOCX, XLS/XLSX/CSV, PPT/PPTX, TXT/MD/JSON, PNG/JPG/SVG, ZIP (tối đa 5 file, mỗi file ≤ 25 MB)</span>
                        <input type="file" id="post-files" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx,.txt,.md,.json,.png,.jpg,.jpeg,.webp,.gif,.svg,.zip" />
                    </label>
                    <div class="selected-files-list" id="selected-files-list">${selectedFilesHtml}</div>
                    <div class="composer-footer">
                        <span class="composer-note">File thật được lưu trong IndexedDB của trình duyệt, tải lại trang không bị mất.</span>
                        <button type="submit" class="btn-primary">${isAdmin ? "Đăng & Xuất bản ngay" : "Gửi bài chờ duyệt"}</button>
                    </div>
                </form>
            </section>
        `;
    }

    function renderSearchToolbarHtml(postsCount) {
        const typeChips = [
            { id: "all", label: "Tất cả file" },
            { id: "pdf", label: "PDF" },
            { id: "word", label: "Word" },
            { id: "excel", label: "Excel / CSV" },
            { id: "slide", label: "Slide" },
            { id: "text", label: "TXT / MD" },
            { id: "image", label: "Ảnh" }
        ];

        const activeFilterReset = state.categoryFilter !== "all" || state.authorFilter !== "all" || state.typeFilter !== "all" || state.searchQuery
            ? `<button type="button" class="filter-chip" data-action="reset-filters">✕ Xóa bộ lọc (${postsCount} kết quả)</button>`
            : "";

        return `
            <div class="toolbar-stack">
                <div class="search-row">
                    <div class="search-box">
                        <input type="text" id="search-input" value="${escapeHtml(state.searchQuery)}" placeholder="Gõ từ khóa tiêu đề, nội dung, tag, tên file hoặc tác giả..." />
                    </div>
                    <select class="sort-select" id="sort-select" aria-label="Sắp xếp">
                        <option value="newest"${state.sortBy === "newest" ? " selected" : ""}>Mới nhất</option>
                        <option value="downloads"${state.sortBy === "downloads" ? " selected" : ""}>Tải nhiều nhất</option>
                        <option value="likes"${state.sortBy === "likes" ? " selected" : ""}>Nhiều lượt thích</option>
                    </select>
                </div>
                <div class="filter-chips">
                    ${typeChips
                        .map((chip) => `<button type="button" class="filter-chip${state.typeFilter === chip.id ? " is-active" : ""}" data-action="filter-type" data-type="${chip.id}">${chip.label}</button>`)
                        .join("")}
                    ${activeFilterReset}
                </div>
            </div>
        `;
    }

    function renderContactView() {
        const messages = S.getContactMessages();
        const recentHtml = messages.length
            ? `
                <div class="guide-card">
                    <h3>Phản hồi đã gửi trên máy này (${messages.length})</h3>
                    <div class="feed-list" style="margin-top:10px;">
                        ${messages.slice(0, 5).map((m) => `
                            <div class="comment-item">
                                <div class="comment-item__head">
                                    <strong>${escapeHtml(m.name)} (${escapeHtml(m.email)})</strong>
                                    <span class="doc-card__time">${escapeHtml(formatTime(m.createdAt))}</span>
                                </div>
                                <p class="comment-item__body">${escapeHtml(m.message)}</p>
                            </div>
                        `).join("")}
                    </div>
                </div>
            `
            : "";

        return `
            <h2 class="box-label" id="magazine-main-title">LIÊN HỆ &amp; HƯỚNG DẪN CHẠY LOCAL</h2>
            <div class="contact-grid">
                <div class="guide-card">
                    <h3>Cách hoạt động hoàn toàn không cần Backend</h3>
                    <ul>
                        <li><strong>Mở trực tiếp từ file HTML (<code>file://</code>):</strong> Toàn bộ dữ liệu bài viết, tài khoản và bình luận lưu trong <code>localStorage</code>; file đính kèm nhị phân (PDF, Word, Excel, Ảnh...) lưu trong <code>IndexedDB</code>.</li>
                        <li><strong>Luồng thành viên:</strong> Vào <em>Log In → Sign Up</em> để tạo tài khoản mới hoặc dùng tài khoản mẫu <code>minh@docshare.local</code> / <code>123456</code>, sau đó đẩy bài viết kèm tài liệu tại Trang chủ.</li>
                        <li><strong>Luồng Admin duyệt bài:</strong> Đăng nhập với <code>admin</code> / <code>admin</code> để vào mục <strong>DUYỆT BÀI VIẾT</strong>, xem trước tài liệu đính kèm rồi phê duyệt hoặc từ chối.</li>
                    </ul>
                </div>
                <form class="guide-card" id="contact-form" style="display:grid; gap:10px;">
                    <h3>Gửi góp ý / Liên hệ</h3>
                    <input type="text" class="field-input" id="contact-name" placeholder="Tên của bạn *" required />
                    <input type="email" class="field-input" id="contact-email" placeholder="Email liên hệ *" required />
                    <textarea class="field-textarea" id="contact-message" placeholder="Nội dung góp ý hoặc báo lỗi tài liệu... *" required></textarea>
                    <div>
                        <button type="submit" class="btn-primary">Lưu phản hồi Local</button>
                    </div>
                </form>
                ${recentHtml}
            </div>
        `;
    }

    function renderAdminReviewView(posts, session) {
        const isAdmin = session && session.role === "admin";
        const pendingCount = posts.filter((p) => p.status === "pending").length;
        const approvedCount = posts.filter((p) => p.status === "approved").length;
        const rejectedCount = posts.filter((p) => p.status === "rejected").length;

        const filteredByStatus = posts.filter((p) => {
            if (state.adminFilter === "all") return true;
            return p.status === state.adminFilter;
        });
        const list = filterAndSortPosts(filteredByStatus);

        const filterPills = [
            { id: "pending", label: `Chờ duyệt (${pendingCount})` },
            { id: "approved", label: `Đã duyệt (${approvedCount})` },
            { id: "rejected", label: `Từ chối (${rejectedCount})` },
            { id: "all", label: `Tất cả (${posts.length})` }
        ];

        const feedHtml = list.length
            ? list.map((p) => renderPostCard(p, session, { moderation: true, showStatus: true })).join("")
            : `
                <div class="empty-state">
                    <h4>Không có bài viết nào trong mục này</h4>
                    <p>Các bài viết do thành viên đẩy lên sẽ xuất hiện tại đây để Admin xem trước tài liệu và phê duyệt.</p>
                </div>
            `;

        return `
            <h2 class="box-label" id="magazine-main-title">DUYỆT BÀI VIẾT &amp; TÀI LIỆU</h2>
            <div class="admin-stats-grid">
                <div class="admin-stat-card"><strong>${pendingCount}</strong><span>Chờ duyệt</span></div>
                <div class="admin-stat-card"><strong>${approvedCount}</strong><span>Đã xuất bản</span></div>
                <div class="admin-stat-card"><strong>${rejectedCount}</strong><span>Từ chối</span></div>
                <div class="admin-stat-card"><strong>${posts.length}</strong><span>Tổng bài viết</span></div>
            </div>
            ${!isAdmin ? `
                <div class="notice-banner notice-banner--warn">
                    <div class="notice-banner__text">Bạn cần đăng nhập bằng tài khoản quản trị (<strong>admin</strong> / <strong>admin</strong>) để thực hiện duyệt hoặc từ chối bài viết.</div>
                    <button type="button" class="btn-primary btn-sm" onclick="window.location.href='${getLoginUrl()}'">Đăng nhập Admin</button>
                </div>
            ` : ""}
            ${renderSearchToolbarHtml(list.length)}
            <div class="filter-chips" style="margin-bottom:16px;">
                ${filterPills.map((fp) => `<button type="button" class="filter-chip${state.adminFilter === fp.id ? " is-active" : ""}" data-action="admin-filter" data-filter="${fp.id}">${fp.label}</button>`).join("")}
            </div>
            <div id="main-results-slot"><div class="feed-list">${feedHtml}</div></div>
        `;
    }

    function buildFeedViewHtml(posts, session) {
        let targetPosts = [];
        let sectionTitle = "BÀI VIẾT TÀI LIỆU";
        let showStatus = false;

        if (state.activeTab === "mine" && session) {
            targetPosts = posts.filter((p) => p.authorId === session.id);
            sectionTitle = "TÀI LIỆU CỦA TÔI (BAO GỒM CHỜ DUYỆT & ĐÃ DUYỆT)";
            showStatus = true;
        } else if (state.activeTab === "saved" && session) {
            targetPosts = posts.filter((p) => p.status === "approved" && Array.isArray(p.bookmarks) && p.bookmarks.includes(session.id));
            sectionTitle = "TÀI LIỆU ĐÃ LƯU";
        } else {
            targetPosts = posts.filter((p) => p.status === "approved");
        }

        const filteredList = filterAndSortPosts(targetPosts);
        let featuredHtml = "";
        let feedPosts = filteredList;
        if (state.activeTab === "home" && !state.searchQuery && state.categoryFilter === "all" && state.authorFilter === "all" && state.typeFilter === "all" && filteredList.length > 0) {
            const featuredPost = filteredList.find((p) => p.featured) || filteredList[0];
            feedPosts = filteredList.filter((p) => p.id !== featuredPost.id);
            featuredHtml = `
                <article class="featured-section" aria-labelledby="magazine-featured-title">
                    <h3 class="section-label" id="magazine-featured-title">FEATURED · TÀI LIỆU NỔI BẬT</h3>
                    <div class="featured-card" style="width:100%;">
                        ${renderPostCard(featuredPost, session, { showStatus })}
                    </div>
                </article>
            `;
        }

        const feedHtml = feedPosts.length
            ? feedPosts.map((p) => renderPostCard(p, session, { showStatus })).join("")
            : (featuredHtml
                ? `<div class="empty-state"><h4>Đã hiển thị tất cả tài liệu nổi bật</h4><p>Hãy đẩy thêm tài liệu mới hoặc chuyển sang các danh mục khác.</p></div>`
                : `<div class="empty-state"><h4>Không tìm thấy tài liệu phù hợp</h4><p>Thử đổi từ khóa tìm kiếm, xóa bộ lọc hoặc đăng tài liệu mới.</p></div>`);

        return {
            sectionTitle,
            count: filteredList.length,
            html: `
                ${featuredHtml}
                <section class="popular-section" aria-labelledby="magazine-popular-title">
                    <h3 class="section-label" id="magazine-popular-title">${escapeHtml(sectionTitle)} (${filteredList.length})</h3>
                    <div class="feed-list">${feedHtml}</div>
                </section>
            `
        };
    }

    function renderMain(posts, session) {
        const mainEl = document.getElementById("box-main");
        if (!mainEl) return;

        if (state.activeTab === "contact") {
            mainEl.innerHTML = renderContactView();
            return;
        }

        if (state.activeTab === "review" && state.mode === "admin") {
            mainEl.innerHTML = renderAdminReviewView(posts, session);
            return;
        }

        const pendingCount = posts.filter((p) => p.status === "pending").length;
        let noticeHtml = "";
        if (state.mode === "home" && !session) {
            noticeHtml = `
                <div class="notice-banner notice-banner--warn">
                    <div class="notice-banner__text">Bạn chưa đăng nhập trên trình duyệt này. Hãy đăng nhập để đẩy bài viết &amp; tài liệu lên hoặc tương tác.</div>
                    <button type="button" class="btn-primary btn-sm" onclick="window.location.href='${getLoginUrl()}'">Đăng nhập ngay</button>
                </div>
            `;
        } else if (state.mode === "admin" && (!session || session.role !== "admin")) {
            noticeHtml = `
                <div class="notice-banner notice-banner--warn">
                    <div class="notice-banner__text">Bạn đang xem giao diện Admin nhưng chưa đăng nhập quyền quản trị (<strong>admin</strong> / <strong>admin</strong>).</div>
                    <button type="button" class="btn-primary btn-sm" onclick="window.location.href='${getLoginUrl()}'">Đăng nhập Admin</button>
                </div>
            `;
        } else if (state.mode === "admin" && pendingCount > 0) {
            noticeHtml = `
                <div class="notice-banner">
                    <div class="notice-banner__text">Hiện có <strong>${pendingCount}</strong> bài viết kèm tài liệu đang chờ quản trị viên phê duyệt.</div>
                    <button type="button" class="btn-primary btn-sm" data-action="switch-tab" data-tab="review">Mở Duyệt bài viết</button>
                </div>
            `;
        }

        const feedView = buildFeedViewHtml(posts, session);
        const composerHtml = (state.activeTab === "home" || state.activeTab === "posts" || state.activeTab === "mine")
            ? renderComposerHtml(session)
            : "";

        mainEl.innerHTML = `
            <h2 class="box-label" id="magazine-main-title">MAIN · ${escapeHtml(state.activeTab === "home" ? "TRANG CHỦ" : feedView.sectionTitle)}</h2>
            ${noticeHtml}
            ${composerHtml}
            ${renderSearchToolbarHtml(feedView.count)}
            <div id="main-results-slot">${feedView.html}</div>
        `;
    }

    function renderFooter(session) {
        const footerEl = document.getElementById("box-footer");
        if (!footerEl) return;

        const roleNav = session
            ? `<button type="button" class="btn-secondary btn-sm" onclick="window.location.href='${session.role === "admin" ? getAdminUrl() : getHomeUrl()}'">${session.role === "admin" ? "Đi tới trang Admin" : "Đi tới trang Thành viên"}</button>`
            : `<button type="button" class="btn-secondary btn-sm" onclick="window.location.href='${getLoginUrl()}'">Đăng nhập / Đăng ký</button>`;

        footerEl.innerHTML = `
            <h2 class="box-label" id="magazine-footer-title">FOOTER</h2>
            <span class="side-item-sub">DocShare Local · Chạy trực tiếp file HTML + IndexedDB (không cần Backend)</span>
            <span class="flex-spacer" aria-hidden="true"></span>
            ${roleNav}
            <button type="button" class="btn-secondary btn-sm" data-action="reset-seed">${state.confirmReset ? "Xác nhận khôi phục mẫu?" : "Khôi phục dữ liệu mẫu"}</button>
        `;
    }

    function renderResultsSlotOnly() {
        const slot = document.getElementById("main-results-slot");
        if (!slot) {
            renderAll();
            return;
        }
        const session = S.getSession();
        const posts = S.getPosts();

        if (state.activeTab === "review" && state.mode === "admin") {
            const filteredByStatus = posts.filter((p) => (state.adminFilter === "all" ? true : p.status === state.adminFilter));
            const list = filterAndSortPosts(filteredByStatus);
            const feedHtml = list.length
                ? list.map((p) => renderPostCard(p, session, { moderation: true, showStatus: true })).join("")
                : `<div class="empty-state"><h4>Không có bài viết nào phù hợp</h4><p>Thử đổi từ khóa tìm kiếm hoặc bộ lọc.</p></div>`;
            slot.innerHTML = `<div class="feed-list">${feedHtml}</div>`;
            return;
        }

        slot.innerHTML = buildFeedViewHtml(posts, session).html;
    }

    function renderAll() {
        const session = S.getSession();
        const posts = S.getPosts();
        const users = S.getUsers();
        const pendingCount = posts.filter((p) => p.status === "pending").length;

        renderHeader(session, pendingCount);
        renderNav(session, posts);
        renderLeftSidebar(posts, users);
        renderRightSidebar(posts);
        renderMain(posts, session);
        renderFooter(session);
        bindDynamicDom();
    }

    function bindDynamicDom() {
        const searchInput = document.getElementById("search-input");
        if (searchInput) {
            searchInput.addEventListener("input", (event) => {
                state.searchQuery = event.target.value;
                renderResultsSlotOnly();
            });
        }

        const titleEl = document.getElementById("post-title");
        if (titleEl) {
            titleEl.addEventListener("input", (e) => {
                state.draftTitle = e.target.value;
            });
        }
        const catEl = document.getElementById("post-category");
        if (catEl) {
            catEl.addEventListener("change", (e) => {
                state.draftCategory = e.target.value;
            });
        }
        const tagsEl = document.getElementById("post-tags");
        if (tagsEl) {
            tagsEl.addEventListener("input", (e) => {
                state.draftTags = e.target.value;
            });
        }
        const descEl = document.getElementById("post-description");
        if (descEl) {
            descEl.addEventListener("input", (e) => {
                state.draftDescription = e.target.value;
            });
        }

        const sortSelect = document.getElementById("sort-select");
        if (sortSelect) {
            sortSelect.addEventListener("change", (event) => {
                state.sortBy = event.target.value;
                renderAll();
            });
        }

        const composerForm = document.getElementById("composer-form");
        if (composerForm) {
            composerForm.addEventListener("submit", handleCreatePost);
        }

        const fileInput = document.getElementById("post-files");
        if (fileInput) {
            fileInput.addEventListener("change", (event) => {
                addPendingFiles(event.target.files);
                event.target.value = "";
            });
        }

        const dropzone = document.getElementById("composer-dropzone");
        if (dropzone) {
            ["dragenter", "dragover"].forEach((evtName) => {
                dropzone.addEventListener(evtName, (e) => {
                    e.preventDefault();
                    dropzone.classList.add("is-dragover");
                });
            });
            ["dragleave", "drop"].forEach((evtName) => {
                dropzone.addEventListener(evtName, (e) => {
                    e.preventDefault();
                    dropzone.classList.remove("is-dragover");
                });
            });
            dropzone.addEventListener("drop", (e) => {
                if (e.dataTransfer && e.dataTransfer.files) {
                    addPendingFiles(e.dataTransfer.files);
                }
            });
        }

        const contactForm = document.getElementById("contact-form");
        if (contactForm) {
            contactForm.addEventListener("submit", (e) => {
                e.preventDefault();
                const name = document.getElementById("contact-name").value.trim();
                const email = document.getElementById("contact-email").value.trim();
                const msg = document.getElementById("contact-message").value.trim();
                if (!name || !email || !msg) {
                    showToast("Vui lòng điền đầy đủ thông tin liên hệ.", "error");
                    return;
                }
                S.saveContactMessage(name, email, msg);
                showToast("Đã lưu phản hồi trên trình duyệt!", "success");
                renderAll();
            });
        }
    }

    function addPendingFiles(fileList) {
        const incoming = Array.from(fileList || []);
        if (!incoming.length) return;
        const fresh = [];
        for (let i = 0; i < incoming.length; i += 1) {
            const f = incoming[i];
            const dup = state.pendingFiles.some(
                (existing) => existing.name === f.name && existing.size === f.size && existing.lastModified === f.lastModified
            );
            if (dup) {
                showToast(`File "${f.name}" đã có trong danh sách đính kèm.`, "error");
            } else {
                fresh.push(f);
            }
        }
        if (!fresh.length) return;
        const combined = state.pendingFiles.concat(fresh);
        const check = S.validateFiles(combined);
        if (!check.ok) {
            showToast(check.error, "error");
            return;
        }
        state.pendingFiles = combined;
        renderSelectedFilesOnly();
    }

    function renderSelectedFilesOnly() {
        const listEl = document.getElementById("selected-files-list");
        if (!listEl) {
            renderAll();
            return;
        }
        listEl.innerHTML = state.pendingFiles
            .map((file, idx) => {
                const ext = S.getExtension(file.name) || "file";
                const kind = S.classifyFile(file.name, file.type);
                const badge = FILE_LABELS[kind] || ext.toUpperCase();
                return `
                    <div class="selected-file-row">
                        <div class="selected-file-row__info">
                            <span class="file-badge file-badge--${escapeHtml(kind)}">${escapeHtml(badge)}</span>
                            <span class="selected-file-row__name">${escapeHtml(file.name)}</span>
                            <span class="attachment-item__size">${escapeHtml(S.formatBytes(file.size))}</span>
                        </div>
                        <button type="button" class="btn-secondary btn-sm btn-danger" data-action="remove-pending-file" data-file-idx="${idx}">Bỏ</button>
                    </div>
                `;
            })
            .join("");
    }

    async function handleCreatePost(event) {
        event.preventDefault();
        const title = document.getElementById("post-title").value;
        const category = document.getElementById("post-category").value;
        const tags = document.getElementById("post-tags").value;
        const description = document.getElementById("post-description").value;

        const result = await S.createPost({ title, category, tags, description }, state.pendingFiles);
        if (!result.ok) {
            showToast(result.error, "error");
            return;
        }

        state.pendingFiles = [];
        state.draftTitle = "";
        state.draftTags = "";
        state.draftDescription = "";
        state.composerOpen = false;
        if (result.post.status === "pending" && state.mode === "home") {
            state.activeTab = "mine";
            showToast("Đã đẩy tài liệu lên! Bài viết đang chờ Admin phê duyệt.", "success");
        } else {
            showToast("Đã đăng và xuất bản tài liệu thành công!", "success");
        }
        renderAll();
    }

    async function downloadAttachment(postId, fileId) {
        const posts = S.getPosts();
        const post = posts.find((p) => p.id === postId);
        const att = post && (post.attachments || []).find((a) => a.fileId === fileId);
        if (!att) {
            showToast("Không tìm thấy thông tin file.", "error");
            return;
        }

        const record = await S.getFileRecord(fileId);
        if (!record || !record.blob) {
            showToast("Không tìm thấy dữ liệu file trong bộ nhớ local.", "error");
            return;
        }

        const url = URL.createObjectURL(record.blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = att.name || record.name || "tai-lieu";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);

        S.incrementDownload(postId);
        showToast(`Đang tải xuống "${att.name}"`, "success");
        renderAll();
        if (state.modalPostId === postId) {
            renderModalContent(postId, fileId);
        }
    }

    function parseCsvRows(csvText) {
        const lines = String(csvText || "").replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim().length > 0);
        return lines.slice(0, 60).map((line) => {
            const cells = [];
            let cur = "";
            let inQuotes = false;
            for (let i = 0; i < line.length; i += 1) {
                const ch = line[i];
                if (ch === '"') {
                    if (inQuotes && line[i + 1] === '"') {
                        cur += '"';
                        i += 1;
                    } else {
                        inQuotes = !inQuotes;
                    }
                } else if (ch === "," && !inQuotes) {
                    cells.push(cur);
                    cur = "";
                } else {
                    cur += ch;
                }
            }
            cells.push(cur);
            return cells;
        });
    }

    function ensureModalContainer() {
        let backdrop = document.getElementById("doc-modal-backdrop");
        if (backdrop) return backdrop;

        backdrop = document.createElement("div");
        backdrop.id = "doc-modal-backdrop";
        backdrop.className = "modal-backdrop";
        backdrop.setAttribute("aria-hidden", "true");
        backdrop.innerHTML = `<div class="modal-dialog" role="dialog" aria-modal="true" id="doc-modal-dialog"></div>`;
        document.body.appendChild(backdrop);

        backdrop.addEventListener("click", (e) => {
            if (e.target === backdrop) {
                closeModal();
            }
        });
        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && state.modalPostId) {
                closeModal();
            }
        });
        return backdrop;
    }

    function closeModal() {
        revokeActivePreview();
        state.modalPostId = null;
        state.modalFileId = null;
        const backdrop = document.getElementById("doc-modal-backdrop");
        if (backdrop) {
            backdrop.classList.remove("is-open");
            backdrop.setAttribute("aria-hidden", "true");
        }
    }

    async function openModal(postId, fileId) {
        S.incrementView(postId);
        state.modalPostId = postId;
        const backdrop = ensureModalContainer();
        backdrop.classList.add("is-open");
        backdrop.setAttribute("aria-hidden", "false");
        await renderModalContent(postId, fileId);
        renderAll();
    }

    async function renderModalContent(postId, requestedFileId) {
        const dialog = document.getElementById("doc-modal-dialog");
        if (!dialog) return;

        const posts = S.getPosts();
        const post = posts.find((p) => p.id === postId);
        if (!post) {
            closeModal();
            return;
        }

        const session = S.getSession();
        const attachments = post.attachments || [];
        const currentAtt = attachments.find((a) => a.fileId === requestedFileId) || attachments[0] || null;
        state.modalFileId = currentAtt ? currentAtt.fileId : null;

        const tabsHtml = attachments.length > 1
            ? `<div class="preview-tabs">${attachments.map((att) => `
                <button type="button" class="filter-chip${currentAtt && currentAtt.fileId === att.fileId ? " is-active" : ""}" data-action="modal-select-file" data-post-id="${escapeHtml(post.id)}" data-file-id="${escapeHtml(att.fileId)}">
                    ${escapeHtml(att.name)} (${escapeHtml(S.formatBytes(att.size))})
                </button>
            `).join("")}</div>`
            : "";

        let previewHtml = `<div class="preview-fallback"><p>Bài viết không có file đính kèm.</p></div>`;
        revokeActivePreview();

        if (currentAtt) {
            const record = await S.getFileRecord(currentAtt.fileId);
            if (!record || !record.blob) {
                previewHtml = `<div class="preview-fallback"><p>Không tìm thấy nội dung file trong bộ nhớ trình duyệt.</p></div>`;
            } else {
                const blobUrl = URL.createObjectURL(record.blob);
                state.activePreviewUrl = blobUrl;

                if (currentAtt.kind === "pdf") {
                    previewHtml = `
                        <div class="flex-row space-between" style="margin-bottom:10px; flex-wrap:wrap;">
                            <span class="side-item-sub">Xem trước PDF trực tiếp trên trình duyệt</span>
                            <div class="attachment-item__actions">
                                <a class="btn-secondary btn-sm" href="${blobUrl}" target="_blank" rel="noopener" style="text-decoration:none;">Mở tab mới</a>
                                <button type="button" class="btn-primary btn-sm" data-action="download" data-post-id="${escapeHtml(post.id)}" data-file-id="${escapeHtml(currentAtt.fileId)}">Tải xuống PDF</button>
                            </div>
                        </div>
                        <iframe class="preview-iframe" src="${blobUrl}" title="${escapeHtml(currentAtt.name)}"></iframe>
                    `;
                } else if (currentAtt.kind === "image") {
                    previewHtml = `
                        <div class="flex-row space-between" style="margin-bottom:10px;">
                            <span class="side-item-sub">${escapeHtml(currentAtt.name)}</span>
                            <button type="button" class="btn-primary btn-sm" data-action="download" data-post-id="${escapeHtml(post.id)}" data-file-id="${escapeHtml(currentAtt.fileId)}">Tải xuống ảnh</button>
                        </div>
                        <img class="preview-image" src="${blobUrl}" alt="${escapeHtml(currentAtt.name)}" />
                    `;
                } else if (currentAtt.kind === "text" || currentAtt.ext === "csv") {
                    let rawText = await record.blob.text();
                    let bodyBlock = "";
                    if (currentAtt.ext === "csv") {
                        const rows = parseCsvRows(rawText);
                        if (rows.length) {
                            const headerCells = rows[0].map((c) => `<th>${escapeHtml(c)}</th>`).join("");
                            const bodyRows = rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("");
                            bodyBlock = `<div class="preview-table-wrap"><table class="preview-table"><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
                        } else {
                            bodyBlock = `<pre class="preview-text">${escapeHtml(rawText)}</pre>`;
                        }
                    } else {
                        if (currentAtt.ext === "json") {
                            try {
                                rawText = JSON.stringify(JSON.parse(rawText), null, 2);
                            } catch (e) {
                                // keep raw text
                            }
                        }
                        bodyBlock = `<pre class="preview-text">${escapeHtml(rawText.slice(0, 40000))}</pre>`;
                    }
                    previewHtml = `
                        <div class="flex-row space-between" style="margin-bottom:10px;">
                            <span class="side-item-sub">${escapeHtml(currentAtt.name)} · ${escapeHtml(S.formatBytes(currentAtt.size))}</span>
                            <button type="button" class="btn-primary btn-sm" data-action="download" data-post-id="${escapeHtml(post.id)}" data-file-id="${escapeHtml(currentAtt.fileId)}">Tải xuống</button>
                        </div>
                        ${bodyBlock}
                    `;
                } else {
                    previewHtml = `
                        <div class="preview-fallback">
                            <span class="file-badge file-badge--${escapeHtml(currentAtt.kind)}" style="margin-bottom:10px;">${escapeHtml(FILE_LABELS[currentAtt.kind] || currentAtt.ext.toUpperCase())}</span>
                            <h4 style="margin:6px 0;">${escapeHtml(currentAtt.name)}</h4>
                            <p class="side-item-sub" style="margin:0 0 14px;">Dung lượng: ${escapeHtml(S.formatBytes(currentAtt.size))} · Định dạng .${escapeHtml(currentAtt.ext)} cần mở bằng phần mềm chuyên dụng sau khi tải về.</p>
                            <button type="button" class="btn-primary" data-action="download" data-post-id="${escapeHtml(post.id)}" data-file-id="${escapeHtml(currentAtt.fileId)}">Tải xuống file gốc</button>
                        </div>
                    `;
                }
            }
        }

        const comments = Array.isArray(post.comments) ? post.comments : [];
        const commentsHtml = comments.length
            ? comments.map((c) => `
                <div class="comment-item">
                    <div class="comment-item__head">
                        <strong>${escapeHtml(c.authorName)}</strong>
                        <span class="doc-card__time">${escapeHtml(formatTime(c.createdAt))}</span>
                    </div>
                    <p class="comment-item__body">${escapeHtml(c.text)}</p>
                </div>
            `).join("")
            : `<p class="side-item-sub">Chưa có bình luận nào. Hãy để lại nhận xét đầu tiên!</p>`;

        const commentFormHtml = session
            ? `
                <form class="comment-form" id="modal-comment-form" data-post-id="${escapeHtml(post.id)}">
                    <input type="text" class="field-input" id="modal-comment-input" placeholder="Viết bình luận về tài liệu này..." required />
                    <button type="submit" class="btn-primary btn-sm">Gửi</button>
                </form>
            `
            : `<p class="side-item-sub"><a href="${getLoginUrl()}">Đăng nhập</a> để viết bình luận.</p>`;

        dialog.innerHTML = `
            <div class="modal-header">
                <div>
                    <h3 class="modal-title">${escapeHtml(post.title)}</h3>
                    <p class="modal-subtitle">Đăng bởi ${escapeHtml(post.authorName)} · ${escapeHtml(post.category)} · ${escapeHtml(formatTime(post.createdAt))} · 👁 ${post.views || 0} · ⬇ ${post.downloads || 0}</p>
                </div>
                <button type="button" class="modal-close" data-action="close-modal" aria-label="Đóng">×</button>
            </div>
            <div class="modal-body">
                <p class="doc-card__desc">${escapeHtml(post.description)}</p>
                ${tabsHtml}
                <div class="preview-stage">${previewHtml}</div>
                <div class="comments-section">
                    <h4 style="margin:0; font-size:0.9rem;">Bình luận (${comments.length})</h4>
                    ${commentsHtml}
                    ${commentFormHtml}
                </div>
            </div>
        `;

        const commentForm = document.getElementById("modal-comment-form");
        if (commentForm) {
            commentForm.addEventListener("submit", (e) => {
                e.preventDefault();
                const input = document.getElementById("modal-comment-input");
                const text = input.value.trim();
                if (!text) return;
                S.addComment(post.id, S.getSession(), text);
                renderModalContent(post.id, state.modalFileId);
                renderAll();
            });
        }
    }

    function handleDocumentClick(event) {
        const target = event.target.closest("[data-action]");
        if (!target) return;

        const action = target.getAttribute("data-action");
        const postId = target.getAttribute("data-post-id");
        const fileId = target.getAttribute("data-file-id");
        const session = S.getSession();

        if (action === "switch-tab") {
            event.preventDefault();
            state.activeTab = target.getAttribute("data-tab") || "home";
            renderAll();
            return;
        }

        if (action === "logout") {
            S.logout();
            window.location.href = getPublicUrl();
            return;
        }

        if (action === "toggle-composer") {
            state.composerOpen = !state.composerOpen;
            renderAll();
            return;
        }

        if (action === "remove-pending-file") {
            const idx = Number(target.getAttribute("data-file-idx"));
            if (!Number.isNaN(idx)) {
                state.pendingFiles.splice(idx, 1);
                renderSelectedFilesOnly();
            }
            return;
        }

        if (action === "filter-category") {
            const cat = target.getAttribute("data-category") || "all";
            state.categoryFilter = state.categoryFilter === cat && cat !== "all" ? "all" : cat;
            if (state.activeTab === "contact") state.activeTab = "home";
            renderAll();
            return;
        }

        if (action === "filter-author") {
            const authorId = target.getAttribute("data-author-id") || "all";
            state.authorFilter = state.authorFilter === authorId ? "all" : authorId;
            if (state.activeTab === "contact") state.activeTab = "home";
            renderAll();
            return;
        }

        if (action === "filter-type") {
            const t = target.getAttribute("data-type") || "all";
            state.typeFilter = state.typeFilter === t && t !== "all" ? "all" : t;
            renderAll();
            return;
        }

        if (action === "reset-filters") {
            state.searchQuery = "";
            state.categoryFilter = "all";
            state.authorFilter = "all";
            state.typeFilter = "all";
            renderAll();
            return;
        }

        if (action === "preview" && postId) {
            openModal(postId, fileId);
            return;
        }

        if (action === "open-detail" && postId) {
            openModal(postId, null);
            return;
        }

        if (action === "modal-select-file" && postId) {
            renderModalContent(postId, fileId);
            return;
        }

        if (action === "close-modal") {
            closeModal();
            return;
        }

        if (action === "download" && postId && fileId) {
            downloadAttachment(postId, fileId);
            return;
        }

        if (action === "like" && postId) {
            if (!session) {
                showToast("Vui lòng đăng nhập để thích tài liệu.", "error");
                return;
            }
            S.toggleLike(postId, session.id);
            renderAll();
            return;
        }

        if (action === "bookmark" && postId) {
            if (!session) {
                showToast("Vui lòng đăng nhập để lưu tài liệu.", "error");
                return;
            }
            S.toggleBookmark(postId, session.id);
            renderAll();
            return;
        }

        if (action === "approve-post" && postId) {
            S.updatePostStatus(postId, "approved", "");
            state.rejectingPostId = null;
            showToast("Đã duyệt và xuất bản bài viết lên trang Public!", "success");
            renderAll();
            return;
        }

        if (action === "open-reject" && postId) {
            state.rejectingPostId = postId;
            renderAll();
            return;
        }

        if (action === "cancel-reject") {
            state.rejectingPostId = null;
            renderAll();
            return;
        }

        if (action === "confirm-reject" && postId) {
            const input = document.getElementById("reject-reason-input");
            const reason = input ? input.value.trim() : "";
            S.updatePostStatus(postId, "rejected", reason || "Nội dung chưa đạt yêu cầu.");
            state.rejectingPostId = null;
            showToast("Đã chuyển bài viết sang trạng thái Từ chối.", "success");
            renderAll();
            return;
        }

        if (action === "toggle-feature" && postId) {
            S.toggleFeaturedPost(postId);
            showToast("Đã cập nhật bài viết nổi bật (Featured).", "success");
            renderAll();
            return;
        }

        if (action === "delete-post" && postId) {
            if (state.confirmDeleteId !== postId) {
                state.confirmDeleteId = postId;
                renderAll();
                setTimeout(() => {
                    if (state.confirmDeleteId === postId) {
                        state.confirmDeleteId = null;
                        renderAll();
                    }
                }, 4000);
                return;
            }
            state.confirmDeleteId = null;
            S.deletePost(postId).then(() => {
                showToast("Đã xóa bài viết và file đính kèm khỏi bộ nhớ local.", "success");
                renderAll();
            });
            return;
        }

        if (action === "admin-filter") {
            state.adminFilter = target.getAttribute("data-filter") || "pending";
            renderAll();
            return;
        }

        if (action === "reset-seed") {
            if (!state.confirmReset) {
                state.confirmReset = true;
                renderAll();
                setTimeout(() => {
                    if (state.confirmReset) {
                        state.confirmReset = false;
                        renderAll();
                    }
                }, 4000);
                return;
            }
            state.confirmReset = false;
            S.seedIfNeeded(true).then(() => {
                showToast("Đã khôi phục dữ liệu tài liệu mẫu!", "success");
                renderAll();
            });
        }
    }

    async function init(mode) {
        state.mode = mode || "public";
        state.activeTab = "home";
        state.composerOpen = state.mode === "home";

        await S.seedIfNeeded(false);

        const grid = document.getElementById("layout-grid");
        if (grid) {
            grid.setAttribute("aria-busy", "false");
        }

        document.addEventListener("click", handleDocumentClick);
        renderAll();
    }

    global.DocShareApp = {
        init
    };
})(window);
