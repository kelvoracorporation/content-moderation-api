# 🛡️ Image Safety Classifier

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D18.0.0-brightgreen.svg)](https://nodejs.org/)

A high-performance, privacy-first content moderation API designed to help developers build safer platforms, protect minors, and ensure workplace compliance. 

> ⚠️ **COMPLIANCE & ETHICAL USE NOTICE**  
> This repository contains **only software code** for educational and moderation purposes. It does **not** contain, link to, or promote any sexually explicit, illegal, or non-consensual imagery. This tool is intended solely for developers building content filtering, workplace safety, or platform moderation systems. Misuse of this software for harassment or illegal activities is strictly prohibited and violates the MIT License.

---

## 🌟 Features

- **🔒 100% Privacy-First**: Processes images locally. No image data is ever sent to external third-party APIs or stored on servers.
- **⚡ Lightning Fast**: Optimized ONNX runtime with multi-slot parallel processing architecture.
- **📊 Detailed Auditing**: Export classification results in structured JSON or human-readable TXT logs for compliance reporting.
- **🌐 RESTful API**: Simple, language-agnostic endpoints ready for integration into any web or mobile application.
- **🐳 Docker Ready**: Easily self-hosted on your own infrastructure with a single command.

---

## 🏗️ Architecture

This project uses a decoupled architecture for maximum scalability:
1. **Backend API**: Node.js + Express, utilizing `@huggingface/transformers` and ONNX runtime.
2. **Frontend UI**: Vanilla HTML/JS/CSS, designed to be hosted on static platforms (Cloudflare Pages, GitHub Pages, Perchance).
3. **Model**: Utilizes the open-source `AdamCodd/vit-base-nsfw-detector` Vision Transformer, quantized for efficient browser/server execution.

---

## 🚀 Quick Start (Local Development)

### Prerequisites
- Node.js (v18 or higher)
- Git

### 1. Clone the Repository
```bash
git clone https://github.com/YOUR_USERNAME/image-safety-classifier.git
cd image-safety-classifier
