// Hàm tạo thông báo tự động biến mất và chuyển trang (không chặn luồng)
const showToast = (message, isError = false, redirectUrl = null, duration = 1200) => {
    const toastDiv = document.createElement("div");
    toastDiv.innerText = message;
    toastDiv.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        background-color: ${isError ? "#c41212" : "#28a745"};
        color: white;
        padding: 14px 18px;
        border-radius: 10px;
        box-shadow: 0 8px 24px rgba(0,0,0,0.18);
        z-index: 9999;
        font-size: 14px;
        font-weight: 600;
        font-family: inherit;
        transition: opacity 0.3s ease;
    `;

    document.body.appendChild(toastDiv);

    setTimeout(() => {
        toastDiv.style.opacity = "0";
        setTimeout(() => {
            toastDiv.remove();
            if (redirectUrl) {
                window.location.href = redirectUrl;
            }
        }, 300);
    }, duration);
};

const ThongBao = (message, redirectUrl = null, duration = 1200) => {
    showToast(message, false, redirectUrl, duration);
};

const ThongBaoLoi = (message, redirectUrl = null, duration = 1500) => {
    showToast(message, true, redirectUrl, duration);
};

// DOM Elements
const container = document.querySelector(".container");
const logInOverlay = () => container.classList.remove("right-panel-active");
const signUpOverlay = () => container.classList.add("right-panel-active");

const nameInput = document.querySelector("#name");
const emailSignUpInput = document.querySelector("#email");
const passwordSignUpInput = document.querySelector("#password");

const emailLoginInput = document.querySelector("#emailLogin");
const passwordLoginInput = document.querySelector("#passwordLogin");

const resetModal = document.querySelector("#reset-modal");
const resetEmailInput = document.querySelector("#reset-email");
const resetPasswordInput = document.querySelector("#reset-password");

if (window.DocShareStorage && typeof window.DocShareStorage.seedIfNeeded === "function") {
    window.DocShareStorage.seedIfNeeded().catch(() => {});
}

// Xử lý Đăng ký
const handleSignUp = (event) => {
    if (event) event.preventDefault();

    const nameVal = nameInput.value.trim();
    const emailVal = emailSignUpInput.value.trim();
    const passwordVal = passwordSignUpInput.value.trim();

    if (window.DocShareStorage) {
        const result = window.DocShareStorage.registerUser(nameVal, emailVal, passwordVal);
        if (!result.ok) {
            ThongBaoLoi(result.error);
            return;
        }
        ThongBao("Đăng ký thành công! Đang chuyển sang đăng nhập...", null, 1100);
        setTimeout(() => {
            emailLoginInput.value = result.user.email;
            passwordLoginInput.value = "";
            nameInput.value = "";
            emailSignUpInput.value = "";
            passwordSignUpInput.value = "";
            logInOverlay();
        }, 1100);
        return;
    }

    if (!nameVal || !emailVal || !passwordVal) {
        ThongBaoLoi("Vui lòng điền đầy đủ thông tin!");
        return;
    }
    if (!emailVal.includes("@")) {
        ThongBaoLoi("Email không hợp lệ!");
        return;
    }
    if (passwordVal.length < 6) {
        ThongBaoLoi("Mật khẩu phải từ 6 ký tự trở lên!");
        return;
    }

    localStorage.setItem("userInfo", JSON.stringify({
        name: nameVal,
        email: emailVal,
        password: passwordVal
    }));
    ThongBao("Đăng ký thành công! Đang chuyển sang đăng nhập...", null, 1100);
    setTimeout(() => {
        nameInput.value = "";
        emailSignUpInput.value = "";
        passwordSignUpInput.value = "";
        logInOverlay();
    }, 1100);
};

// Xử lý Đăng nhập
const handleLogin = (event) => {
    if (event) event.preventDefault();
    const emailVal = emailLoginInput.value.trim();
    const passwordVal = passwordLoginInput.value.trim();

    if (window.DocShareStorage) {
        const result = window.DocShareStorage.authenticateUser(emailVal, passwordVal);
        if (!result.ok) {
            ThongBaoLoi(result.error);
            return;
        }
        const msg = result.user.role === "admin"
            ? "Đăng nhập Admin thành công!"
            : `Chào mừng ${result.user.name}! Đang vào trang chủ...`;
        ThongBao(msg, result.redirect, 800);
        return;
    }

    if (!emailVal || !passwordVal) {
        ThongBaoLoi("Vui lòng nhập đầy đủ thông tin!");
        return;
    }
    if (emailVal === "admin" && passwordVal === "admin") {
        ThongBao("Đăng nhập Admin thành công!", "./../Main/main_admin/home_admin.html", 800);
        return;
    }
    const storedUser = JSON.parse(localStorage.getItem("userInfo"));
    if (!storedUser) {
        ThongBaoLoi("Tài khoản không tồn tại. Vui lòng đăng ký!");
        return;
    }
    if (emailVal === storedUser.email && passwordVal === storedUser.password) {
        ThongBao("Đăng nhập thành công! Đang vào trang chủ...", "./../Main/main_home/home.html", 900);
    } else {
        ThongBaoLoi("Tài khoản hoặc mật khẩu không chính xác!");
    }
};

const openResetModal = (event) => {
    if (event) event.preventDefault();
    if (!resetModal) return;
    resetEmailInput.value = emailLoginInput.value.trim();
    resetPasswordInput.value = "";
    resetModal.classList.add("is-open");
    resetModal.setAttribute("aria-hidden", "false");
};

const closeResetModal = () => {
    if (!resetModal) return;
    resetModal.classList.remove("is-open");
    resetModal.setAttribute("aria-hidden", "true");
};

const handleResetPassword = () => {
    if (!window.DocShareStorage) return;
    const result = window.DocShareStorage.resetLocalPassword(
        resetEmailInput.value,
        resetPasswordInput.value
    );
    if (!result.ok) {
        ThongBaoLoi(result.error);
        return;
    }
    closeResetModal();
    ThongBao("Đã cập nhật mật khẩu mới thành công!");
};

if (resetModal) {
    resetModal.addEventListener("click", (event) => {
        if (event.target === resetModal) {
            closeResetModal();
        }
    });
}
