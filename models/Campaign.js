const mongoose = require('mongoose');

const campaignSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  whatsappConnectionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'WhatsAppConnection',
    required: true
  },
  name: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    trim: true
  },
  type: {
    type: String,
    enum: ['broadcast', 'drip', 'remarketing', 'welcome'],
    required: true
  },
  status: {
    type: String,
    enum: ['draft', 'scheduled', 'running', 'paused', 'completed', 'cancelled'],
    default: 'draft'
  },
  content: {
    message: {
      text: String,
      media: {
        type: {
          type: String,
          enum: ['image', 'video', 'audio', 'document']
        },
        url: String,
        caption: String,
        filename: String
      },
      buttons: [{
        id: String,
        text: String,
        url: String
      }]
    },
    variables: [{
      name: String,
      defaultValue: String,
      required: Boolean
    }]
  },
  targeting: {
    segments: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Segment'
    }],
    tags: [String],
    contacts: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Contact'
    }],
    filters: {
      stage: [String],
      status: [String],
      dateRange: {
        start: Date,
        end: Date,
        field: {
          type: String,
          enum: ['createdAt', 'lastInteraction', 'updatedAt']
        }
      },
      customFields: [{
        field: String,
        operator: {
          type: String,
          enum: ['equals', 'contains', 'startsWith', 'endsWith', 'exists']
        },
        value: String
      }]
    }
  },
  schedule: {
    type: {
      type: String,
      enum: ['immediate', 'scheduled', 'recurring'],
      default: 'immediate'
    },
    scheduledAt: Date,
    timezone: {
      type: String,
      default: 'America/Sao_Paulo'
    },
    recurring: {
      frequency: {
        type: String,
        enum: ['daily', 'weekly', 'monthly']
      },
      interval: Number, // Every X days/weeks/months
      daysOfWeek: [Number], // 0-6 for Sunday-Saturday
      endDate: Date
    },
    businessHours: {
      enabled: Boolean,
      start: String, // HH:MM format
      end: String    // HH:MM format
    }
  },
  throttling: {
    enabled: {
      type: Boolean,
      default: true
    },
    messagesPerHour: {
      type: Number,
      default: 100
    },
    delayBetweenMessages: {
      type: Number,
      default: 5 // seconds
    }
  },
  tracking: {
    enabled: {
      type: Boolean,
      default: true
    },
    utmSource: String,
    utmMedium: String,
    utmCampaign: String,
    customParameters: {
      type: Map,
      of: String
    }
  },
  statistics: {
    totalContacts: {
      type: Number,
      default: 0
    },
    sent: {
      type: Number,
      default: 0
    },
    delivered: {
      type: Number,
      default: 0
    },
    read: {
      type: Number,
      default: 0
    },
    replied: {
      type: Number,
      default: 0
    },
    failed: {
      type: Number,
      default: 0
    },
    optedOut: {
      type: Number,
      default: 0
    },
    clicks: {
      type: Number,
      default: 0
    },
    conversionRate: {
      type: Number,
      default: 0
    },
    estimatedCost: {
      type: Number,
      default: 0
    }
  },
  messages: [{
    contactId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Contact'
    },
    status: {
      type: String,
      enum: ['pending', 'sent', 'delivered', 'read', 'replied', 'failed', 'opted-out'],
      default: 'pending'
    },
    sentAt: Date,
    deliveredAt: Date,
    readAt: Date,
    repliedAt: Date,
    failedAt: Date,
    errorMessage: String,
    messageId: String, // WhatsApp message ID
    personalizedContent: {
      text: String,
      variables: {
        type: Map,
        of: String
      }
    }
  }],
  abTest: {
    enabled: Boolean,
    variants: [{
      name: String,
      content: {
        message: {
          text: String,
          media: {
            type: String,
            url: String,
            caption: String
          }
        }
      },
      percentage: Number,
      statistics: {
        sent: Number,
        delivered: Number,
        read: Number,
        replied: Number
      }
    }],
    winnerVariant: String,
    testDuration: Number // hours
  }
}, {
  timestamps: true
});

// Indexes
campaignSchema.index({ userId: 1, status: 1 });
campaignSchema.index({ whatsappConnectionId: 1 });
campaignSchema.index({ type: 1 });
campaignSchema.index({ 'schedule.scheduledAt': 1 });
campaignSchema.index({ createdAt: -1 });

// Virtual properties
campaignSchema.virtual('deliveryRate').get(function() {
  if (this.statistics.sent === 0) return 0;
  return (this.statistics.delivered / this.statistics.sent) * 100;
});

campaignSchema.virtual('readRate').get(function() {
  if (this.statistics.delivered === 0) return 0;
  return (this.statistics.read / this.statistics.delivered) * 100;
});

campaignSchema.virtual('responseRate').get(function() {
  if (this.statistics.delivered === 0) return 0;
  return (this.statistics.replied / this.statistics.delivered) * 100;
});

// Methods
campaignSchema.methods.updateStatistics = function(type, messageId = null) {
  const updates = {};
  
  switch (type) {
    case 'sent':
      updates['statistics.sent'] = (this.statistics.sent || 0) + 1;
      break;
    case 'delivered':
      updates['statistics.delivered'] = (this.statistics.delivered || 0) + 1;
      break;
    case 'read':
      updates['statistics.read'] = (this.statistics.read || 0) + 1;
      break;
    case 'replied':
      updates['statistics.replied'] = (this.statistics.replied || 0) + 1;
      break;
    case 'failed':
      updates['statistics.failed'] = (this.statistics.failed || 0) + 1;
      break;
    case 'opted-out':
      updates['statistics.optedOut'] = (this.statistics.optedOut || 0) + 1;
      break;
    case 'clicked':
      updates['statistics.clicks'] = (this.statistics.clicks || 0) + 1;
      break;
  }
  
  // Update message status if messageId provided
  if (messageId) {
    const message = this.messages.id(messageId);
    if (message) {
      message.status = type;
      message[`${type}At`] = new Date();
    }
  }
  
  // Calculate conversion rate
  if (this.statistics.delivered > 0) {
    updates['statistics.conversionRate'] = (this.statistics.replied / this.statistics.delivered) * 100;
  }
  
  return this.updateOne({ $set: updates });
};

campaignSchema.methods.canStart = function() {
  if (this.status !== 'draft' && this.status !== 'scheduled') return false;
  if (!this.content.message.text && !this.content.message.media) return false;
  if (this.targeting.contacts.length === 0 && this.targeting.segments.length === 0) return false;
  return true;
};

campaignSchema.methods.getTotalRecipients = async function() {
  const Contact = mongoose.model('Contact');
  
  let query = { userId: this.userId, whatsappConnectionId: this.whatsappConnectionId };
  
  // Add targeting filters
  if (this.targeting.contacts.length > 0) {
    query._id = { $in: this.targeting.contacts };
  }
  
  if (this.targeting.tags.length > 0) {
    query['tags.name'] = { $in: this.targeting.tags };
  }
  
  if (this.targeting.filters.stage.length > 0) {
    query.stage = { $in: this.targeting.filters.stage };
  }
  
  if (this.targeting.filters.status.length > 0) {
    query.status = { $in: this.targeting.filters.status };
  }
  
  if (this.targeting.filters.dateRange.start && this.targeting.filters.dateRange.end) {
    const field = this.targeting.filters.dateRange.field || 'createdAt';
    query[field] = {
      $gte: this.targeting.filters.dateRange.start,
      $lte: this.targeting.filters.dateRange.end
    };
  }
  
  return await Contact.countDocuments(query);
};

campaignSchema.methods.getEstimatedCost = function() {
  // Simple cost calculation - can be enhanced
  const costPerMessage = 0.05; // $0.05 per message
  return this.statistics.totalContacts * costPerMessage;
};

module.exports = mongoose.model('Campaign', campaignSchema);