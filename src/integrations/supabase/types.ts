export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      ads: {
        Row: {
          active: boolean
          click_url: string | null
          company: string
          created_at: string
          description: string | null
          embed_id: string
          hashtags: string[]
          id: string
          impressions: number
          max_views_per_user: number
          platform: string
          source: string
          sponsored: boolean
          video_url: string | null
        }
        Insert: {
          active?: boolean
          click_url?: string | null
          company: string
          created_at?: string
          description?: string | null
          embed_id: string
          hashtags?: string[]
          id?: string
          impressions?: number
          max_views_per_user?: number
          platform: string
          source?: string
          sponsored?: boolean
          video_url?: string | null
        }
        Update: {
          active?: boolean
          click_url?: string | null
          company?: string
          created_at?: string
          description?: string | null
          embed_id?: string
          hashtags?: string[]
          id?: string
          impressions?: number
          max_views_per_user?: number
          platform?: string
          source?: string
          sponsored?: boolean
          video_url?: string | null
        }
        Relationships: []
      }
      api_keys: {
        Row: {
          created_at: string
          credits_used: number
          id: string
          key_hash: string
          last_used_at: string | null
          name: string
          prefix: string
          revoked: boolean
          user_id: string
        }
        Insert: {
          created_at?: string
          credits_used?: number
          id?: string
          key_hash: string
          last_used_at?: string | null
          name: string
          prefix: string
          revoked?: boolean
          user_id: string
        }
        Update: {
          created_at?: string
          credits_used?: number
          id?: string
          key_hash?: string
          last_used_at?: string | null
          name?: string
          prefix?: string
          revoked?: boolean
          user_id?: string
        }
        Relationships: []
      }
      api_usage: {
        Row: {
          cost: number
          created_at: string
          id: string
          key_id: string | null
          model: string
          user_id: string
        }
        Insert: {
          cost: number
          created_at?: string
          id?: string
          key_id?: string | null
          model: string
          user_id: string
        }
        Update: {
          cost?: number
          created_at?: string
          id?: string
          key_id?: string | null
          model?: string
          user_id?: string
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          key: string
          updated_at: string
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          value: Json
        }
        Update: {
          key?: string
          updated_at?: string
          value?: Json
        }
        Relationships: []
      }
      credit_log: {
        Row: {
          ad_id: string | null
          created_at: string
          credits: number
          id: string
          response_text: string | null
          user_id: string
        }
        Insert: {
          ad_id?: string | null
          created_at?: string
          credits: number
          id?: string
          response_text?: string | null
          user_id: string
        }
        Update: {
          ad_id?: string | null
          created_at?: string
          credits?: number
          id?: string
          response_text?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "credit_log_ad_id_fkey"
            columns: ["ad_id"]
            isOneToOne: false
            referencedRelation: "ads"
            referencedColumns: ["id"]
          },
        ]
      }
      device_fingerprints: {
        Row: {
          city: string | null
          country: string | null
          created_at: string
          device_hash: string
          id: string
          ip: string | null
          ip_hash: string
          is_vpn: boolean
          isp: string | null
          last_seen: string
          region: string | null
          user_agent: string | null
          user_id: string
        }
        Insert: {
          city?: string | null
          country?: string | null
          created_at?: string
          device_hash: string
          id?: string
          ip?: string | null
          ip_hash: string
          is_vpn?: boolean
          isp?: string | null
          last_seen?: string
          region?: string | null
          user_agent?: string | null
          user_id: string
        }
        Update: {
          city?: string | null
          country?: string | null
          created_at?: string
          device_hash?: string
          id?: string
          ip?: string | null
          ip_hash?: string
          is_vpn?: boolean
          isp?: string | null
          last_seen?: string
          region?: string | null
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          ads_watched: number
          avatar_url: string | null
          block_reason: string | null
          blocked: boolean
          created_at: string
          credits: number
          display_name: string | null
          email: string | null
          id: string
          last_seen_at: string | null
        }
        Insert: {
          ads_watched?: number
          avatar_url?: string | null
          block_reason?: string | null
          blocked?: boolean
          created_at?: string
          credits?: number
          display_name?: string | null
          email?: string | null
          id: string
          last_seen_at?: string | null
        }
        Update: {
          ads_watched?: number
          avatar_url?: string | null
          block_reason?: string | null
          blocked?: boolean
          created_at?: string
          credits?: number
          display_name?: string | null
          email?: string | null
          id?: string
          last_seen_at?: string | null
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      watch_sessions: {
        Row: {
          ad_id: string
          claimed_at: string | null
          id: string
          started_at: string
          user_id: string
        }
        Insert: {
          ad_id: string
          claimed_at?: string | null
          id?: string
          started_at?: string
          user_id: string
        }
        Update: {
          ad_id?: string
          claimed_at?: string | null
          id?: string
          started_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "watch_sessions_ad_id_fkey"
            columns: ["ad_id"]
            isOneToOne: false
            referencedRelation: "ads"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      claim_watch: {
        Args: {
          _min_seconds: number
          _reward: number
          _session: string
          _text: string
          _user: string
        }
        Returns: number
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      spend_credits: {
        Args: { _cost: number; _key: string; _model: string; _user: string }
        Returns: number
      }
    }
    Enums: {
      app_role: "admin" | "user"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "user"],
    },
  },
} as const
