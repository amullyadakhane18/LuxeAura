const nodemailer = require('nodemailer');
const mongoose = require('mongoose');

const canQueryModel = (Model, methodName) => {
    if (!Model || typeof Model[methodName] !== 'function') return false;
    return mongoose.connection.readyState === 1 || Model[methodName] !== mongoose.Model[methodName];
};

let customMailTransport = null;

const getTransporter = () => {
    if (customMailTransport) {
        return customMailTransport;
    }

    const host = process.env.BREVO_SMTP_HOST;
    const port = Number(process.env.BREVO_SMTP_PORT) || 587;
    const user = process.env.BREVO_SMTP_USER;
    const pass = process.env.BREVO_SMTP_KEY;

    if (!host || !user || !pass) {
        return null;
    }

    return nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass }
    });
};

// Allows automated tests to inject a mock mail transport without exposing SMTP credentials
const setMailTransportForTest = (transport) => {
    customMailTransport = transport || null;
};

const getFromHeader = () => {
    const fromName = process.env.EMAIL_FROM_NAME || 'LuxeAura Haute Joaillerie';
    const fromEmail = process.env.EMAIL_FROM || 'concierge@luxeaura.in';
    return `"${fromName}" <${fromEmail}>`;
};

const escapeHtml = (value) => {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
};

const formatINR = (amount) => {
    const safe = Number.isFinite(Number(amount)) ? Number(amount) : 0;
    return `₹${safe.toLocaleString('en-IN')}`;
};

const buildOrderEmailHtml = ({
    kicker,
    title,
    greeting,
    intro,
    order,
    highlightLines = [],
    footerNote = 'Every LuxeAura creation is BIS 916 hallmarked and dispatched via insured armored courier.'
}) => {
    const itemsRows = (order.items || [])
        .map((item) => {
            const sizeBadge = item.selectedSize
                ? `<div style="font-size:12px;color:#7E7368;margin-top:2px;">Size: ${escapeHtml(item.selectedSize)}</div>`
                : '';
            return `
                <tr>
                    <td style="padding:10px 0;border-bottom:1px solid #E9E0D3;color:#1A1715;font-size:14px;">
                        <strong>${escapeHtml(item.productName)}</strong>
                        ${sizeBadge}
                        <div style="font-size:12px;color:#7E7368;margin-top:2px;">Qty: ${Number(item.quantity) || 1} × ${escapeHtml(formatINR(item.unitPrice))}</div>
                    </td>
                    <td style="padding:10px 0;border-bottom:1px solid #E9E0D3;text-align:right;color:#1A1715;font-size:14px;white-space:nowrap;">
                        ${escapeHtml(formatINR(item.subtotal))}
                    </td>
                </tr>
            `;
        })
        .join('');

    const highlightsHtml = highlightLines.length > 0
        ? `
            <div style="background:#F7F3EC;border:1px solid #E9E0D3;padding:14px 16px;margin:18px 0;">
                ${highlightLines
                    .map(
                        (line) => `
                            <div style="margin:4px 0;font-size:13px;color:#29231E;">
                                <strong style="color:#967A43;">${escapeHtml(line.label)}:</strong> ${escapeHtml(line.value)}
                            </div>
                        `
                    )
                    .join('')}
            </div>
        `
        : '';

    return `
        <div style="background:#F7F3EC;padding:32px 16px;font-family:'Montserrat',Arial,sans-serif;color:#29231E;">
            <div style="max-width:620px;margin:0 auto;background:#FDFBF7;border:1px solid #E9E0D3;padding:32px;">
                <div style="border-bottom:1px solid #E9E0D3;padding-bottom:16px;margin-bottom:22px;">
                    <div style="font-size:11px;letter-spacing:0.25em;text-transform:uppercase;color:#967A43;margin-bottom:6px;">
                        MAISON LUXEAURA · ${escapeHtml(kicker)}
                    </div>
                    <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:26px;color:#1A1715;">
                        ${escapeHtml(title)}
                    </h1>
                </div>

                <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#29231E;">
                    ${escapeHtml(greeting)}
                </p>
                <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#5C534A;">
                    ${escapeHtml(intro)}
                </p>

                <div style="background:#F2ECE3;border:1px solid #E9E0D3;padding:14px 16px;margin-bottom:18px;">
                    <table style="width:100%;border-collapse:collapse;font-size:13px;">
                        <tr>
                            <td style="padding:3px 0;color:#7E7368;">Order Number</td>
                            <td style="padding:3px 0;text-align:right;font-weight:600;color:#1A1715;">#${escapeHtml(order.orderNumber)}</td>
                        </tr>
                        <tr>
                            <td style="padding:3px 0;color:#7E7368;">Order Status</td>
                            <td style="padding:3px 0;text-align:right;font-weight:600;color:#1A1715;">${escapeHtml(order.orderStatus)}</td>
                        </tr>
                        <tr>
                            <td style="padding:3px 0;color:#7E7368;">Payment</td>
                            <td style="padding:3px 0;text-align:right;color:#1A1715;">${escapeHtml(order.paymentMethod)} · ${escapeHtml(order.paymentStatus)}</td>
                        </tr>
                        <tr>
                            <td style="padding:3px 0;color:#7E7368;">Order Total</td>
                            <td style="padding:3px 0;text-align:right;font-weight:600;color:#1A1715;">${escapeHtml(formatINR(order.totalAmount))}</td>
                        </tr>
                    </table>
                </div>

                ${highlightsHtml}

                ${itemsRows ? `
                    <div style="margin-top:20px;">
                        <div style="font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:#7E7368;margin-bottom:8px;">
                            Order Summary
                        </div>
                        <table style="width:100%;border-collapse:collapse;">
                            ${itemsRows}
                        </table>
                    </div>
                ` : ''}

                <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #E9E0D3;font-size:12px;line-height:1.6;color:#7E7368;">
                    ${escapeHtml(footerNote)}
                </p>
            </div>
        </div>
    `;
};

const ORDER_EMAIL_TEMPLATES = {
    ORDER_PLACED: ({ order, customerName }) => ({
        subject: `LuxeAura Order Placed — #${order.orderNumber}`,
        title: 'Your Acquisition Request is Received',
        kicker: 'ORDER CONFIRMATION',
        greeting: `Dear ${customerName},`,
        intro:
            order.paymentMethod === 'Online'
                ? `Thank you for choosing Maison LuxeAura. Your order #${order.orderNumber} has been created and is awaiting verified Razorpay payment confirmation.`
                : `Thank you for choosing Maison LuxeAura. Your Cash on Delivery order #${order.orderNumber} has been placed and queued for atelier verification.`,
        highlightLines: [
            {
                label: 'Delivery Destination',
                value: `${order.shippingAddress?.recipientName || customerName}, ${order.shippingAddress?.city || ''}, ${order.shippingAddress?.state || ''} ${order.shippingAddress?.pincode || ''}`.trim()
            }
        ]
    }),
    ONLINE_PAYMENT_SUCCESS: ({ order, customerName }) => ({
        subject: `LuxeAura Payment Verified — Order #${order.orderNumber}`,
        title: 'Online Payment Confirmed',
        kicker: 'PAYMENT RECEIPT',
        greeting: `Dear ${customerName},`,
        intro: `We have received and verified your Razorpay payment for order #${order.orderNumber}. Your creation is now moving into atelier preparation.`,
        highlightLines: [
            { label: 'Amount Paid', value: formatINR(order.totalAmount) },
            ...(order.payment?.razorpayOrderId ? [{ label: 'Razorpay Order ID', value: order.payment.razorpayOrderId }] : []),
            ...(order.payment?.razorpayPaymentId ? [{ label: 'Razorpay Payment ID', value: order.payment.razorpayPaymentId }] : []),
            ...(order.payment?.mode ? [{ label: 'Payment Mode', value: order.payment.mode }] : [])
        ]
    }),
    ORDER_CONFIRMED: ({ order, customerName }) => ({
        subject: `LuxeAura Order Confirmed — #${order.orderNumber}`,
        title: 'Order Confirmed by Atelier',
        kicker: 'ORDER CONFIRMED',
        greeting: `Dear ${customerName},`,
        intro: `Your LuxeAura order #${order.orderNumber} has been confirmed. Our master karigars and quality specialists are preparing your piece with hallmark certification.`,
        highlightLines: []
    }),
    ORDER_SHIPPED: ({ order, customerName }) => ({
        subject: `LuxeAura Order Dispatched — #${order.orderNumber}`,
        title: 'Your Creation Has Been Dispatched',
        kicker: 'INSURED DISPATCH',
        greeting: `Dear ${customerName},`,
        intro: `Your order #${order.orderNumber} has left our Jaipur atelier via insured courier transit.`,
        highlightLines: [
            ...(order.tracking?.courierName ? [{ label: 'Courier Partner', value: order.tracking.courierName }] : []),
            ...(order.tracking?.trackingNumber ? [{ label: 'Tracking Number', value: order.tracking.trackingNumber }] : []),
            ...(order.tracking?.trackingUrl ? [{ label: 'Tracking Link', value: order.tracking.trackingUrl }] : [])
        ]
    }),
    ORDER_DELIVERED: ({ order, customerName }) => ({
        subject: `LuxeAura Order Delivered — #${order.orderNumber}`,
        title: 'Order Delivered Safely',
        kicker: 'DELIVERY COMPLETE',
        greeting: `Dear ${customerName},`,
        intro: `Your LuxeAura order #${order.orderNumber} has been delivered. We trust this creation will be cherished for generations.`,
        highlightLines: []
    }),
    ORDER_CANCELLED: ({ order, customerName, reason }) => ({
        subject: `LuxeAura Order Cancelled — #${order.orderNumber}`,
        title: 'Order Cancelled',
        kicker: 'CANCELLATION NOTICE',
        greeting: `Dear ${customerName},`,
        intro: `Your LuxeAura order #${order.orderNumber} has been cancelled.`,
        highlightLines: [
            ...(reason || order.cancellation?.reason
                ? [{ label: 'Cancellation Reason', value: reason || order.cancellation.reason }]
                : []),
            ...(order.refundStatus && order.refundStatus !== 'Not Required'
                ? [{ label: 'Refund Status', value: order.refundStatus }]
                : [])
        ]
    }),
    REFUND_INITIATED: ({ order, customerName, refund }) => ({
        subject: `LuxeAura Refund Initiated — Order #${order.orderNumber}`,
        title: 'Refund Record Initiated',
        kicker: 'REFUND UPDATE',
        greeting: `Dear ${customerName},`,
        intro: `A refund of ${formatINR(refund?.amount || 0)} has been initiated for order #${order.orderNumber}.`,
        highlightLines: [
            { label: 'Refund ID', value: refund?.refundId || '' },
            { label: 'Refund Amount', value: formatINR(refund?.amount || 0) },
            { label: 'Refund Method', value: refund?.method || 'Original Payment Mode' },
            { label: 'Current Status', value: refund?.status || 'Pending' },
            ...(refund?.reason ? [{ label: 'Reason', value: refund.reason }] : [])
        ]
    }),
    REFUND_STATUS_UPDATED: ({ order, customerName, refund }) => ({
        subject: `LuxeAura Refund ${refund?.status || 'Updated'} — Order #${order.orderNumber}`,
        title: `Refund Status: ${refund?.status || 'Updated'}`,
        kicker: 'REFUND UPDATE',
        greeting: `Dear ${customerName},`,
        intro: `Your refund ${refund?.refundId || ''} for order #${order.orderNumber} has been updated to ${refund?.status || 'Updated'}.`,
        highlightLines: [
            { label: 'Refund ID', value: refund?.refundId || '' },
            { label: 'Refund Amount', value: formatINR(refund?.amount || 0) },
            { label: 'Status', value: refund?.status || '' },
            ...(refund?.transactionRef ? [{ label: 'Reference ID', value: refund.transactionRef }] : []),
            ...(refund?.failureReason ? [{ label: 'Note', value: refund.failureReason }] : [])
        ]
    }),
    RETURN_REQUESTED: ({ order, customerName, reason }) => ({
        subject: `LuxeAura Return Requested — Order #${order.orderNumber}`,
        title: 'Return Request Received',
        kicker: 'RETURN REQUEST',
        greeting: `Dear ${customerName},`,
        intro: `We have received your return request for order #${order.orderNumber}. Our atelier concierge will review it shortly.`,
        highlightLines: [
            { label: 'Return Status', value: 'Requested' },
            ...(reason ? [{ label: 'Reason', value: reason }] : [])
        ]
    }),
    RETURN_STATUS_UPDATED: ({ order, customerName, reason }) => ({
        subject: `LuxeAura Return ${order.returnRequest?.status || 'Updated'} — Order #${order.orderNumber}`,
        title: `Return Status: ${order.returnRequest?.status || 'Updated'}`,
        kicker: 'RETURN UPDATE',
        greeting: `Dear ${customerName},`,
        intro: `Your return request for order #${order.orderNumber} has been updated to ${order.returnRequest?.status || 'Updated'}.`,
        highlightLines: [
            { label: 'Return Status', value: order.returnRequest?.status || 'Updated' },
            ...(reason ? [{ label: 'Atelier Note', value: reason }] : []),
            ...(order.refundStatus && order.refundStatus !== 'Not Required'
                ? [{ label: 'Refund Status', value: order.refundStatus }]
                : [])
        ]
    })
};

// Registration Email OTP
const sendOtpEmail = async (email, otp) => {
    try {
        const transporter = getTransporter();
        if (!transporter) {
            throw new Error('SMTP configuration is missing');
        }
        const mailOptions = {
            from: getFromHeader(),
            to: email,
            subject: 'Your LuxeAura Verification OTP',
            text: `Your LuxeAura OTP is ${otp}. It is valid for 5 minutes. Do not share it with anyone.`,
            html: `
                <div style="font-family: Arial, sans-serif; padding: 20px;">
                    <h2>Welcome to LuxeAura!</h2>
                    <p>Your email verification OTP is:</p>
                    <h1 style="letter-spacing: 8px;">${otp}</h1>
                    <p>This OTP is valid for 5 minutes.</p>
                    <p>Please do not share this OTP with anyone.</p>
                </div>
            `
        };

        const info = await transporter.sendMail(mailOptions);
        console.log('Registration OTP email sent:', info.messageId);

        return true;

    } catch (error) {
        console.error('Registration Email Error:', error.message);
        throw new Error('Unable to send verification OTP email');
    }
};

// Forgot Password OTP
const sendPasswordResetOtpEmail = async (email, otp) => {
    try {
        const transporter = getTransporter();
        if (!transporter) {
            throw new Error('SMTP configuration is missing');
        }
        const mailOptions = {
            from: getFromHeader(),
            to: email,
            subject: 'LuxeAura Password Reset OTP',
            text: `Your LuxeAura password reset OTP is ${otp}. It is valid for 5 minutes. Do not share it with anyone.`,
            html: `
                <div style="font-family: Arial, sans-serif; padding: 20px;">
                    <h2>LuxeAura Password Reset</h2>
                    <p>We received a request to reset your password.</p>
                    <p>Your password reset OTP is:</p>
                    <h1 style="letter-spacing: 8px;">${otp}</h1>
                    <p>This OTP is valid for 5 minutes.</p>
                    <p>If you did not request this, please ignore this email.</p>
                    <p>Do not share this OTP with anyone.</p>
                </div>
            `
        };

        const info = await transporter.sendMail(mailOptions);
        console.log('Password Reset OTP email sent:', info.messageId);

        return true;

    } catch (error) {
        console.error('Password Reset Email Error:', error.message);
        throw new Error('Unable to send password reset OTP email');
    }
};

/**
 * Send a deduplicated, non-blocking order/payment/refund notification email.
 * Never throws; email failures never reverse an order, payment, or refund operation.
 */
const sendOrderNotification = async ({
    OrderModel,
    order,
    recipientEmail,
    customerName = 'Valued Client',
    eventType,
    eventKey,
    reason = '',
    refund = null
}) => {
    if (!order || !eventType || !eventKey) {
        return { sent: false, skipped: true, reason: 'missing_params' };
    }

    const email = typeof recipientEmail === 'string' ? recipientEmail.trim().toLowerCase() : '';
    if (!email) {
        return { sent: false, skipped: true, reason: 'missing_recipient' };
    }

    const existingLog = Array.isArray(order.notificationLog) ? order.notificationLog : [];
    if (existingLog.some((entry) => entry.eventKey === eventKey && entry.status === 'Sent')) {
        return { sent: false, deduplicated: true };
    }

    // Atomically reserve notification slot if OrderModel.updateOne is available on real DB or mocked
    if (canQueryModel(OrderModel, 'updateOne') && order._id) {
        try {
            const res = await OrderModel.updateOne(
                {
                    _id: order._id,
                    'notificationLog.eventKey': { $ne: eventKey }
                },
                {
                    $push: {
                        notificationLog: {
                            eventKey,
                            type: eventType,
                            recipient: email,
                            status: 'Skipped',
                            sentAt: new Date()
                        }
                    }
                }
            );
            if (res && res.matchedCount === 0) {
                return { sent: false, deduplicated: true };
            }
        } catch {
            // Continue gracefully in mocked test environments
        }
    }

    const templateBuilder = ORDER_EMAIL_TEMPLATES[eventType];
    if (!templateBuilder) {
        return { sent: false, skipped: true, reason: 'unknown_event_type' };
    }

    const content = templateBuilder({ order, customerName, reason, refund });
    const html = buildOrderEmailHtml({ ...content, order });
    const text = `${content.title}\n\n${content.greeting}\n${content.intro}\nOrder #${order.orderNumber} | Status: ${order.orderStatus} | Total: ${formatINR(order.totalAmount)}`;

    const transporter = getTransporter();
    if (!transporter) {
        return { sent: false, skipped: true, reason: 'smtp_not_configured' };
    }

    try {
        await transporter.sendMail({
            from: getFromHeader(),
            to: email,
            subject: content.subject,
            text,
            html
        });

        if (canQueryModel(OrderModel, 'updateOne') && order._id) {
            try {
                await OrderModel.updateOne(
                    { _id: order._id, 'notificationLog.eventKey': eventKey },
                    {
                        $set: {
                            'notificationLog.$.status': 'Sent',
                            'notificationLog.$.sentAt': new Date(),
                            'notificationLog.$.error': ''
                        }
                    }
                );
            } catch {
                // Ignore log persistence error
            }
        }

        if (Array.isArray(order.notificationLog)) {
            const existing = order.notificationLog.find((entry) => entry.eventKey === eventKey);
            if (existing) {
                existing.status = 'Sent';
                existing.sentAt = new Date();
            } else {
                order.notificationLog.push({
                    eventKey,
                    type: eventType,
                    recipient: email,
                    status: 'Sent',
                    sentAt: new Date()
                });
            }
        }

        return { sent: true };
    } catch (error) {
        console.error(`Order Notification Email Error (${eventType}):`, error.message);

        if (canQueryModel(OrderModel, 'updateOne') && order._id) {
            try {
                await OrderModel.updateOne(
                    { _id: order._id, 'notificationLog.eventKey': eventKey },
                    {
                        $set: {
                            'notificationLog.$.status': 'Failed',
                            'notificationLog.$.error': String(error.message || 'Send failed').slice(0, 300)
                        }
                    }
                );
            } catch {
                // Ignore log persistence error
            }
        }

        return { sent: false, failed: true, error: error.message };
    }
};

module.exports = {
    sendOtpEmail,
    sendPasswordResetOtpEmail,
    sendOrderNotification,
    setMailTransportForTest,
    ORDER_EMAIL_TEMPLATES
};
